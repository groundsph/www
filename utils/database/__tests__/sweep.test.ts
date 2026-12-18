import crypto from "node:crypto"
import { afterAll, describe, expect, it } from "bun:test"
import type { Client } from "pg"
import {
    DATA_SWEEP_RULES,
    formatDataSweepMarkdown,
    runDataSweep,
    serializeDataSweepReport,
    type DataSweepReport,
    type DataSweepRuleResult,
} from "@/utils/database/sweep"
import {
    createTemporaryRehearsalDatabase,
    withClient,
} from "./support/test-database"

const database = await createTemporaryRehearsalDatabase()
const describeDb = database ? describe : describe.skip

afterAll(async () => {
    await database?.drop()
})

function id(): string {
    return crypto.randomUUID()
}

async function insertUser(
    client: Client,
    options: { role?: string | null } = {}
): Promise<string> {
    const userId = id()
    const email = `${userId}@example.test`
    if ("role" in options) {
        await client.query(
            `INSERT INTO "user" (id, name, email, role) VALUES ($1, 'Test User', $2, $3)`,
            [userId, email, options.role]
        )
    } else {
        await client.query(
            `INSERT INTO "user" (id, name, email) VALUES ($1, 'Test User', $2)`,
            [userId, email]
        )
    }
    return userId
}

async function insertCafe(
    client: Client,
    options: {
        priceLevel?: string
        gallery?: string[] | null
        lat?: number | null
        lng?: number | null
        address?: string
        ownerIds?: string[] | null
        hiddenGem?: boolean
    } = {}
): Promise<string> {
    const cafeId = id()
    await client.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, lat, lng, gallery, owner_ids, is_hidden_gem)
         VALUES ($1, $2, $3, $4, 'Manila', 'Metro Manila', 'NCR',
                 $5, $6, $7, $8, $9, $10)`,
        [
            cafeId,
            `Cafe ${cafeId.slice(0, 8)}`,
            `cafe-${cafeId}`,
            options.address ?? "123 Test St",
            options.priceLevel ?? "mid",
            options.lat === undefined ? 14.5995 : options.lat,
            options.lng === undefined ? 120.9842 : options.lng,
            options.gallery ?? null,
            options.ownerIds ?? null,
            options.hiddenGem ?? false,
        ]
    )
    return cafeId
}

async function insertMenuItem(
    client: Client,
    cafeId: string,
    price: number,
    options: { allergens?: string[] | null; showcased?: boolean } = {}
): Promise<string> {
    const itemId = id()
    await client.query(
        `INSERT INTO cafe_menu_items
            (id, cafe_id, name, category, price, is_available, allergens, is_showcased)
         VALUES ($1, $2, 'Item', 'Coffee', $3, true, $4, $5)`,
        [itemId, cafeId, price, options.allergens ?? null, options.showcased ?? false]
    )
    return itemId
}

async function insertReview(
    client: Client,
    cafeId: string,
    userId: string,
    options: { rating?: number; likesCount?: number } = {}
): Promise<string> {
    const reviewId = id()
    await client.query(
        `INSERT INTO reviews (id, cafe_id, user_id, rating, comment, likes_count)
         VALUES ($1, $2, $3, $4, 'Review', $5)`,
        [
            reviewId,
            cafeId,
            userId,
            options.rating ?? 5,
            options.likesCount ?? 0,
        ]
    )
    return reviewId
}

async function insertCampaign(
    client: Client,
    cafeId: string,
    createdBy: string,
    options: {
        maxRedemptions?: number
        maxPerUser?: number | null
        discountValue?: number
        currentRedemptions?: number
        startDate?: string
        endDate?: string
    } = {}
): Promise<string> {
    const campaignId = id()
    await client.query(
        `INSERT INTO discount_campaigns
            (id, cafe_id, name, discount_type, discount_value, max_redemptions,
             current_redemptions, max_per_user, start_date, end_date, created_by)
         VALUES ($1, $2, 'Promo', 'percentage', $3, $4, $5, $6, $7, $8, $9)`,
        [
            campaignId,
            cafeId,
            options.discountValue ?? 10,
            options.maxRedemptions ?? 10,
            options.currentRedemptions ?? 0,
            options.maxPerUser === undefined ? 1 : options.maxPerUser,
            options.startDate ?? "2026-12-01T00:00:00Z",
            options.endDate ?? "2026-12-31T00:00:00Z",
            createdBy,
        ]
    )
    return campaignId
}

async function insertVoucher(
    client: Client,
    campaignId: string,
    options: { userId?: string | null; status?: string } = {}
): Promise<{ voucherId: string; code: string }> {
    const voucherId = id()
    const code = `GROUNDS-${voucherId.slice(0, 8)}`
    await client.query(
        `INSERT INTO discount_vouchers (id, campaign_id, code, status, user_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [
            voucherId,
            campaignId,
            code,
            options.status ?? "claimed",
            options.userId ?? null,
        ]
    )
    return { voucherId, code }
}

async function insertRedemptionLog(
    client: Client,
    voucherId: string,
    campaignId: string,
    cafeId: string,
    redeemedBy: string,
    code: string
): Promise<string> {
    const logId = id()
    await client.query(
        `INSERT INTO voucher_redemption_logs
            (id, voucher_id, campaign_id, cafe_id, redeemed_by, code,
             discount_type, discount_value, redemption_method)
         VALUES ($1, $2, $3, $4, $5, $6, 'percentage', 10, 'qr_scan')`,
        [logId, voucherId, campaignId, cafeId, redeemedBy, code]
    )
    return logId
}

function rule(report: DataSweepReport, id: string): DataSweepRuleResult {
    const found = report.rules.find((entry) => entry.id === id)
    if (!found) throw new Error(`Missing sweep rule ${id}`)
    return found
}

function keys(result: DataSweepRuleResult): string[] {
    return result.rows.map((row) => row.key)
}

describeDb("one-time data sweep", () => {
    it("lists every rule and finds nothing on an empty restored schema", async () => {
        const report = await withClient(database!.url, runDataSweep)
        expect(report.format).toBe(1)
        expect(report.rules.map((entry) => entry.id)).toEqual(
            DATA_SWEEP_RULES.map((entry) => entry.id)
        )
        expect(report.totalViolations).toBe(0)
        expect(report.rules.every((entry) => entry.count === 0)).toBe(true)
    })

    it("reports stored rows that violate catalogue, identity and moderation rules", async () => {
        const findings = await withClient(database!.url, async (client) => {
            const invalidRole = await insertUser(client, { role: "superadmin" })
            const nullRole = await insertUser(client, { role: null })
            const normalUser = await insertUser(client)

            const invalidAllergenReviewer = await insertUser(client)
            await client.query(
                "UPDATE profiles SET dietary_allergens = $1 WHERE id = $2",
                [["milk", "dust"], invalidAllergenReviewer]
            )

            const invalidReviewCafe = await insertCafe(client)
            const invalidReview = await insertReview(client, invalidReviewCafe, normalUser, {
                rating: 6,
            })

            const menuCafe = await insertCafe(client)
            const negativePriceItem = await insertMenuItem(client, menuCafe, -5, {
                allergens: ["milk", "dust"],
            })

            const galleryCafe = await insertCafe(client, {
                gallery: Array.from({ length: 13 }, (_, i) => `https://cdn.grounds.ph/${i}.webp`),
            })

            const outsideCafe = await insertCafe(client, {
                lat: 10.328257,
                lng: 483.90964,
            })

            const missingLocationCafe = await insertCafe(client, {
                lat: null,
                lng: null,
                address: "",
            })

            const orphanOwner = id()
            const orphanOwnerCafe = await insertCafe(client, {
                ownerIds: [orphanOwner],
            })

            const driftedPriceCafe = await insertCafe(client, { priceLevel: "budget" })
            for (let i = 0; i < 5; i++) {
                await insertMenuItem(client, driftedPriceCafe, 300)
            }

            const orphanSuggestion = id()
            await client.query(
                `INSERT INTO menu_item_suggestions
                    (id, cafe_id, user_id, type, target_item_id, suggested_data)
                 VALUES ($1, $2, $3, 'edit', $4, '{}'::jsonb)`,
                [orphanSuggestion, menuCafe, normalUser, id()]
            )

            const visitCafe = await insertCafe(client)
            const selfVisitCafe = await insertCafe(client)
            const unknownVisitCafe = await insertCafe(client)
            const tooManyVisit = id()
            const selfVisit = id()
            const unknownVisit = id()
            const unknownCompanion = id()
            await client.query(
                `INSERT INTO cafe_visits (id, user_id, cafe_id, companions)
                 VALUES ($1, $2, $3, $4::uuid[])`,
                [
                    tooManyVisit,
                    normalUser,
                    visitCafe,
                    [
                        await insertUser(client),
                        await insertUser(client),
                        await insertUser(client),
                        await insertUser(client),
                        await insertUser(client),
                        await insertUser(client),
                    ],
                ]
            )
            await client.query(
                `INSERT INTO cafe_visits (id, user_id, cafe_id, companions)
                 VALUES ($1, $2, $3, $4::uuid[])`,
                [selfVisit, normalUser, selfVisitCafe, [normalUser]]
            )
            await client.query(
                `INSERT INTO cafe_visits (id, user_id, cafe_id, companions)
                 VALUES ($1, $2, $3, $4::uuid[])`,
                [unknownVisit, normalUser, unknownVisitCafe, [unknownCompanion]]
            )

            const showcaseCafe = await insertCafe(client)
            const showcase1 = await insertMenuItem(client, showcaseCafe, 200, { showcased: true })
            const showcase2 = await insertMenuItem(client, showcaseCafe, 210, { showcased: true })

            return {
                invalidRole,
                nullRole,
                invalidAllergenReviewer,
                invalidReview,
                negativePriceItem,
                galleryCafe,
                outsideCafe,
                missingLocationCafe,
                orphanOwnerCafe,
                driftPriceCafe: driftedPriceCafe,
                orphanSuggestion,
                tooManyVisit,
                selfVisit,
                unknownVisit,
                showcaseCafe,
                showcaseItems: [showcase1, showcase2],
            }
        })

        const report = await withClient(database!.url, runDataSweep)

        expect(keys(rule(report, "user_role_invalid"))).toEqual(
            expect.arrayContaining([findings.invalidRole, findings.nullRole])
        )
        expect(keys(rule(report, "review_rating_out_of_range"))).toContain(
            findings.invalidReview
        )
        expect(keys(rule(report, "menu_item_price_negative"))).toContain(
            findings.negativePriceItem
        )
        expect(keys(rule(report, "menu_item_allergen_invalid"))).toContain(
            findings.negativePriceItem
        )
        expect(keys(rule(report, "profile_dietary_allergen_invalid"))).toContain(
            findings.invalidAllergenReviewer
        )
        expect(keys(rule(report, "cafe_gallery_too_large"))).toContain(
            findings.galleryCafe
        )
        expect(keys(rule(report, "cafe_coordinates_outside_philippines"))).toContain(
            findings.outsideCafe
        )
        expect(keys(rule(report, "cafe_required_location_missing"))).toContain(
            findings.missingLocationCafe
        )
        expect(keys(rule(report, "cafe_owner_orphan"))).toContain(
            findings.orphanOwnerCafe
        )
        expect(keys(rule(report, "cafe_price_level_drift"))).toContain(
            findings.driftPriceCafe
        )
        expect(keys(rule(report, "menu_suggestion_target_orphan"))).toContain(
            findings.orphanSuggestion
        )
        expect(keys(rule(report, "visit_too_many_companions"))).toContain(
            findings.tooManyVisit
        )
        expect(keys(rule(report, "visit_companion_is_self"))).toContain(
            findings.selfVisit
        )
        expect(keys(rule(report, "visit_companion_unknown"))).toContain(
            findings.unknownVisit
        )
        expect(keys(rule(report, "cafe_multiple_showcase_items"))).toContain(
            findings.showcaseCafe
        )
    })

    it("reports stored rows that violate discount and denormalised-counter rules", async () => {
        const ids = await withClient(database!.url, async (client) => {
            const owner = await insertUser(client)
            const user = await insertUser(client)
            const cafeId = await insertCafe(client)

            const invalidCampaign = await insertCampaign(client, cafeId, owner, {
                maxRedemptions: 0,
                maxPerUser: 0,
                discountValue: 150,
                startDate: "2026-12-31T00:00:00Z",
                endDate: "2026-12-01T00:00:00Z",
            })

            const driftCampaign = await insertCampaign(client, cafeId, owner, {
                currentRedemptions: 5,
            })
            expect(driftCampaign).toBeTruthy()

            const oversoldCampaign = await insertCampaign(client, cafeId, owner, {
                maxRedemptions: 1,
                currentRedemptions: 2,
                maxPerUser: 5,
            })
            const oversoldVoucher1 = await insertVoucher(client, oversoldCampaign, {
                userId: user,
                status: "redeemed",
            })
            const oversoldVoucher2 = await insertVoucher(client, oversoldCampaign, {
                userId: user,
                status: "redeemed",
            })
            await insertRedemptionLog(
                client,
                oversoldVoucher1.voucherId,
                oversoldCampaign,
                cafeId,
                owner,
                oversoldVoucher1.code
            )
            await insertRedemptionLog(
                client,
                oversoldVoucher2.voucherId,
                oversoldCampaign,
                cafeId,
                owner,
                oversoldVoucher2.code
            )

            const doubleVoucher = await insertVoucher(client, oversoldCampaign, {
                userId: user,
                status: "redeemed",
            })
            await insertRedemptionLog(
                client,
                doubleVoucher.voucherId,
                oversoldCampaign,
                cafeId,
                owner,
                doubleVoucher.code
            )
            await insertRedemptionLog(
                client,
                doubleVoucher.voucherId,
                oversoldCampaign,
                cafeId,
                owner,
                doubleVoucher.code
            )

            const capCampaign = await insertCampaign(client, cafeId, owner, {
                maxPerUser: 1,
                maxRedemptions: 10,
            })
            await insertVoucher(client, capCampaign, { userId: user, status: "claimed" })
            await insertVoucher(client, capCampaign, { userId: user, status: "claimed" })

            const reviewCafe = await insertCafe(client)
            const driftReview = await insertReview(client, reviewCafe, user, {
                likesCount: 5,
            })
            const duplicateReview = await insertReview(client, reviewCafe, owner, {
                likesCount: 2,
            })
            await client.query(
                `INSERT INTO review_interactions (review_id, user_id, interaction_type)
                 VALUES ($1, $2, 'like'), ($1, $2, 'like')`,
                [duplicateReview, user]
            )

            const collectionId = id()
            await client.query(
                `INSERT INTO collections
                    (id, user_id, title, slug, items, item_count, likes_count, saves_count)
                 VALUES ($1, $2, 'List', $3, '[]'::jsonb, 5, 4, 3)`,
                [collectionId, user, `collection-${collectionId}`]
            )

            const crawlId = id()
            await client.query(
                `INSERT INTO cafe_crawls
                    (id, user_id, title, slug, item_count, likes_count, saves_count)
                 VALUES ($1, $2, 'Route', $3, 5, 4, 3)`,
                [crawlId, user, `crawl-${crawlId}`]
            )

            return {
                invalidCampaign,
                driftCampaign,
                oversoldCampaign,
                doubleVoucherId: doubleVoucher.voucherId,
                capCampaign,
                driftReview,
                duplicateReviewKey: `${duplicateReview}:${user}`,
                collectionId,
                crawlId,
            }
        })

        const report = await withClient(database!.url, runDataSweep)

        expect(keys(rule(report, "discount_campaign_invalid"))).toContain(
            ids.invalidCampaign
        )
        expect(keys(rule(report, "discount_campaign_redemptions_drift"))).toContain(
            ids.driftCampaign
        )
        expect(keys(rule(report, "discount_campaign_oversold"))).toContain(
            ids.oversoldCampaign
        )
        expect(keys(rule(report, "discount_voucher_redeemed_twice"))).toContain(
            ids.doubleVoucherId
        )
        expect(
            rule(report, "discount_max_per_user_exceeded").rows.some(
                (row) =>
                    (row.details as { campaign_id?: string }).campaign_id === ids.capCampaign
            )
        ).toBe(true)
        expect(keys(rule(report, "review_likes_count_drift"))).toContain(
            ids.driftReview
        )
        expect(keys(rule(report, "review_duplicate_like"))).toContain(
            ids.duplicateReviewKey
        )
        expect(keys(rule(report, "collection_likes_count_drift"))).toContain(
            ids.collectionId
        )
        expect(keys(rule(report, "collection_item_count_drift"))).toContain(
            ids.collectionId
        )
        expect(keys(rule(report, "collection_saves_count_drift"))).toContain(
            ids.collectionId
        )
        expect(keys(rule(report, "cafe_crawl_likes_count_drift"))).toContain(
            ids.crawlId
        )
        expect(keys(rule(report, "cafe_crawl_item_count_drift"))).toContain(
            ids.crawlId
        )
        expect(keys(rule(report, "cafe_crawl_saves_count_drift"))).toContain(
            ids.crawlId
        )
    })

    it("produces the same report and Markdown for the same database state", async () => {
        const first = await withClient(database!.url, runDataSweep)
        const second = await withClient(database!.url, runDataSweep)

        expect(serializeDataSweepReport(first)).toBe(
            serializeDataSweepReport(second)
        )

        const markdown = formatDataSweepMarkdown(first, {
            artefact: {
                label: "groundsph-prod-test.sql",
                path: "/backups/groundsph-prod-test.sql",
                sha256: "abc123",
            },
        })
        expect(markdown).toContain("`groundsph-prod-test.sql`")
        expect(markdown).toContain("/backups/groundsph-prod-test.sql")
        expect(markdown).toContain("abc123")
        expect(markdown).toBe(
            formatDataSweepMarkdown(second, {
                artefact: {
                    label: "groundsph-prod-test.sql",
                    path: "/backups/groundsph-prod-test.sql",
                    sha256: "abc123",
                },
            })
        )
    })
})
