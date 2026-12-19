import { afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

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
        await client.query("SELECT 1 FROM discount_campaigns LIMIT 0")
        await client.query("SELECT 1 FROM discount_vouchers LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../../app")

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

function buildApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request) => {
                const userId = request.headers.get("x-test-user")
                if (!userId) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.com`,
                        name: "Discount Test",
                        image: null,
                    },
                }
            },
            loadProfile: async (userId) => ({
                id: userId,
                username: null,
                role: "user",
                isPrivate: false,
                profileCompleted: false,
                moderatorRegions: [],
            }),
        },
    })
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []

async function createUser(name: string): Promise<string> {
    const id = randomUUID()
    createdUserIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, is_private, profile_completed, moderator_regions)
             VALUES ($1, $2, $3, $4, 'user', false, false, '{}')`,
            [
                id,
                name,
                `${id}@example.com`,
                `discount_${id.replace(/-/g, "").slice(-12)}`,
            ],
        )
    })
    return id
}

async function createCafe(options: {
    isTest?: boolean
    isActive?: boolean
    isPublished?: boolean
} = {}): Promise<string> {
    const id = randomUUID()
    createdCafeIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region, price_level, is_test, is_active, is_published)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'budget', $8, $9, $10)`,
            [
                id,
                `Discount Test Cafe ${id.slice(0, 8)}`,
                `discount-test-cafe-${id}`,
                "123 Test Street",
                "Manila",
                "Metro Manila",
                "NCR",
                options.isTest ?? false,
                options.isActive ?? true,
                options.isPublished ?? true,
            ],
        )
    })
    return id
}

interface CampaignFixture {
    cafeId: string
    createdBy: string
    name?: string
    description?: string | null
    discountType?: "percentage" | "fixed_amount" | "free_item"
    discountValue?: number
    freeItemName?: string | null
    freeItemDescription?: string | null
    maxRedemptions?: number
    maxPerUser?: number
    minPurchaseAmount?: number | null
    codePrefix?: string
    startDate?: Date
    endDate?: Date
    status?: "draft" | "active" | "paused" | "expired" | "archived"
    isPublic?: boolean
    qrCodeEnabled?: boolean
    termsAndConditions?: string | null
    imageUrl?: string | null
}

async function createCampaign(input: CampaignFixture): Promise<string> {
    const id = randomUUID()
    const now = new Date()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO discount_campaigns
                (id, cafe_id, name, description, discount_type, discount_value,
                 free_item_name, free_item_description, max_redemptions, max_per_user,
                 min_purchase_amount, code_prefix, start_date, end_date, status,
                 is_public, qr_code_enabled, terms_and_conditions, image_url, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
            [
                id,
                input.cafeId,
                input.name ?? "Opening Offer",
                input.description ?? "A public campaign",
                input.discountType ?? "percentage",
                input.discountValue ?? 20,
                input.freeItemName ?? null,
                input.freeItemDescription ?? null,
                input.maxRedemptions ?? 5,
                input.maxPerUser ?? 1,
                input.minPurchaseAmount ?? null,
                input.codePrefix ?? "SECRETPREFIX",
                input.startDate ?? new Date(now.getTime() - 60 * 60 * 1000),
                input.endDate ?? new Date(now.getTime() + 24 * 60 * 60 * 1000),
                input.status ?? "active",
                input.isPublic ?? true,
                input.qrCodeEnabled ?? false,
                input.termsAndConditions ?? "One per person",
                input.imageUrl ?? null,
                input.createdBy,
            ],
        )
    })
    return id
}

async function createVoucher(campaignId: string, code?: string): Promise<string> {
    const voucherCode = code ?? `GROUNDS-${randomUUID().slice(0, 4).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO discount_vouchers (campaign_id, code, status)
             VALUES ($1, $2, 'available')`,
            [campaignId, voucherCode],
        )
    })
    return voucherCode
}

afterEach(async () => {
    if (!liveDatabaseUrl) return
    await withClient(async (client) => {
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                createdCafeIds.splice(0),
            ])
        }
        if (createdUserIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
                createdUserIds.splice(0),
            ])
        }
    })
})

const PUBLIC_CAMPAIGN_FIELDS = [
    "cafe_id",
    "cafe_name",
    "cafe_slug",
    "description",
    "discount_type",
    "discount_value",
    "end_date",
    "free_item_description",
    "free_item_name",
    "id",
    "image_url",
    "max_per_user",
    "min_purchase_amount",
    "name",
    "start_date",
    "terms_and_conditions",
].sort()

describe.skipIf(liveDatabaseUrl === null)("public discounts", () => {
    test("a visitor lists a cafe's public campaigns and reads one campaign's public fields", async () => {
        const owner = await createUser("Campaign Owner")
        const cafe = await createCafe()
        const publicId = await createCampaign({ cafeId: cafe, createdBy: owner })
        const draftId = await createCampaign({
            cafeId: cafe,
            createdBy: owner,
            name: "Draft Offer",
            status: "draft",
        })
        const privateId = await createCampaign({
            cafeId: cafe,
            createdBy: owner,
            name: "Private Offer",
            isPublic: false,
        })

        const app = buildApp()

        const listResponse = await app.handle(
            new Request(`http://localhost/v1/discounts/campaigns?cafe_id=${cafe}`),
        )
        expect(listResponse.status).toBe(200)
        const listBody = (await listResponse.json()) as {
            campaigns: Array<Record<string, unknown>>
        }
        expect(listBody.campaigns).toHaveLength(1)
        const listed = listBody.campaigns[0]!
        expect(listed.id).toBe(publicId)
        expect(Object.keys(listed).sort()).toEqual(PUBLIC_CAMPAIGN_FIELDS)
        for (const forbidden of [
            "created_by",
            "createdBy",
            "code_prefix",
            "codePrefix",
            "qr_code_enabled",
            "qrCodeEnabled",
            "max_redemptions",
            "maxRedemptions",
            "current_redemptions",
            "currentRedemptions",
            "is_public",
            "status",
        ]) {
            expect(Object.hasOwn(listed, forbidden)).toBe(false)
        }

        const detailResponse = await app.handle(
            new Request(`http://localhost/v1/discounts/campaigns/${publicId}`),
        )
        expect(detailResponse.status).toBe(200)
        const detail = (await detailResponse.json()) as Record<string, unknown>
        expect(detail.id).toBe(publicId)
        expect(detail.name).toBe("Opening Offer")
        expect(detail.discount_type).toBe("percentage")
        expect(detail.discount_value).toBe(20)
        expect(Object.keys(detail).sort()).toEqual(PUBLIC_CAMPAIGN_FIELDS)

        for (const hiddenId of [draftId, privateId, randomUUID()]) {
            const hidden = await app.handle(
                new Request(`http://localhost/v1/discounts/campaigns/${hiddenId}`),
            )
            expect(hidden.status).toBe(404)
        }
    }, 20_000)

    test("campaigns attached to a test, unpublished or deactivated cafe are not public", async () => {
        const owner = await createUser("Campaign Owner")
        const app = buildApp()

        const hiddenCafes = [
            await createCafe({ isTest: true }),
            await createCafe({ isPublished: false }),
            await createCafe({ isActive: false }),
        ]

        for (const cafe of hiddenCafes) {
            const campaignId = await createCampaign({
                cafeId: cafe,
                createdBy: owner,
            })
            const list = await app.handle(
                new Request(
                    `http://localhost/v1/discounts/campaigns?cafe_id=${cafe}`,
                ),
            )
            expect(list.status).toBe(200)
            expect(
                ((await list.json()) as { campaigns: unknown[] }).campaigns,
            ).toEqual([])
            const detail = await app.handle(
                new Request(
                    `http://localhost/v1/discounts/campaigns/${campaignId}`,
                ),
            )
            expect(detail.status).toBe(404)
        }
    }, 20_000)

    test("a signed-in person claims a voucher from a campaign, and a retry with the same idempotency key does not claim a second one", async () => {
        const owner = await createUser("Campaign Owner")
        const claimer = await createUser("Voucher Claimer")
        const cafe = await createCafe()
        const campaignId = await createCampaign({
            cafeId: cafe,
            createdBy: owner,
            maxPerUser: 2,
            maxRedemptions: 5,
        })
        const firstCode = await createVoucher(campaignId)
        const secondCode = await createVoucher(campaignId)

        const app = buildApp()
        const idempotencyKey = randomUUID()
        const claim = () =>
            app.handle(
                new Request(
                    `http://localhost/v1/discounts/campaigns/${campaignId}/claim`,
                    {
                        method: "POST",
                        headers: {
                            "x-test-user": claimer,
                            "idempotency-key": idempotencyKey,
                        },
                    },
                ),
            )

        const first = await claim()
        expect(first.status).toBe(200)
        const firstBody = (await first.json()) as {
            voucher: {
                id: string
                code: string
                campaign_id: string
                status: string
            }
        }
        expect([firstCode, secondCode]).toContain(firstBody.voucher.code)
        expect(firstBody.voucher.campaign_id).toBe(campaignId)
        expect(firstBody.voucher.status).toBe("claimed")

        const retry = await claim()
        expect(retry.status).toBe(200)
        expect(await retry.json()).toEqual(firstBody)

        const rows = await withClient(async (client) => {
            const result = await client.query<{
                user_id: string | null
                status: string
            }>(
                `SELECT user_id, status FROM discount_vouchers
                  WHERE campaign_id = $1
                  ORDER BY code`,
                [campaignId],
            )
            return result.rows
        })
        expect(rows).toHaveLength(2)
        const claimed = rows.filter((row) => row.status === "claimed")
        expect(claimed).toHaveLength(1)
        expect(claimed[0]!.user_id).toBe(claimer)
        expect(rows.filter((row) => row.status === "available")).toHaveLength(1)
    }, 20_000)

    test("a signed-in person claims by code, and an unknown or already-claimed code is refused", async () => {
        const owner = await createUser("Campaign Owner")
        const firstUser = await createUser("First Claimer")
        const secondUser = await createUser("Second Claimer")
        const cafe = await createCafe()
        const campaignId = await createCampaign({
            cafeId: cafe,
            createdBy: owner,
            maxPerUser: 2,
        })
        const code = await createVoucher(campaignId)
        const app = buildApp()

        const claim = (userId: string, bodyCode: string, key: string) =>
            app.handle(
                new Request("http://localhost/v1/discounts/vouchers/claim", {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "x-test-user": userId,
                        "idempotency-key": key,
                    },
                    body: JSON.stringify({ code: bodyCode }),
                }),
            )

        const unknown = await claim(
            firstUser,
            "GROUNDS-NOPE-NOPE",
            randomUUID(),
        )
        expect(unknown.status).toBe(404)
        expect(
            ((await unknown.json()) as { error: { code: string } }).error.code,
        ).toBe("not_found")

        const key = randomUUID()
        const first = await claim(firstUser, code.toLowerCase(), key)
        expect(first.status).toBe(200)
        const firstBody = (await first.json()) as {
            voucher: { id: string; code: string; status: string }
        }
        expect(firstBody.voucher.code).toBe(code)
        expect(firstBody.voucher.status).toBe("claimed")

        const retry = await claim(firstUser, code, key)
        expect(retry.status).toBe(200)
        expect(await retry.json()).toEqual(firstBody)

        const alreadyClaimed = await claim(secondUser, code, randomUUID())
        expect(alreadyClaimed.status).toBe(404)
        expect(
            (
                (await alreadyClaimed.json()) as {
                    error: { code: string }
                }
            ).error.code,
        ).toBe("not_found")

        const rows = await withClient(async (client) => {
            const result = await client.query<{
                user_id: string | null
                status: string
            }>(
                `SELECT user_id, status FROM discount_vouchers
                  WHERE campaign_id = $1`,
                [campaignId],
            )
            return result.rows
        })
        expect(rows).toEqual([{ user_id: firstUser, status: "claimed" }])
    }, 20_000)

    test("a campaign's claim limit is enforced", async () => {
        const owner = await createUser("Campaign Owner")
        const firstUser = await createUser("Limit User One")
        const secondUser = await createUser("Limit User Two")
        const cafe = await createCafe()
        const perUserCampaign = await createCampaign({
            cafeId: cafe,
            createdBy: owner,
            maxPerUser: 1,
            maxRedemptions: 5,
        })
        await createVoucher(perUserCampaign)
        await createVoucher(perUserCampaign)

        const inventoryCampaign = await createCampaign({
            cafeId: cafe,
            createdBy: owner,
            name: "Last Voucher Offer",
            maxPerUser: 5,
            maxRedemptions: 1,
        })
        await createVoucher(inventoryCampaign)

        const app = buildApp()
        const claimCampaign = (userId: string, campaignId: string, key: string) =>
            app.handle(
                new Request(
                    `http://localhost/v1/discounts/campaigns/${campaignId}/claim`,
                    {
                        method: "POST",
                        headers: {
                            "x-test-user": userId,
                            "idempotency-key": key,
                        },
                    },
                ),
            )

        const first = await claimCampaign(
            firstUser,
            perUserCampaign,
            randomUUID(),
        )
        expect(first.status).toBe(200)

        const overPerUser = await claimCampaign(
            firstUser,
            perUserCampaign,
            randomUUID(),
        )
        expect(overPerUser.status).toBe(422)
        expect(
            (
                (await overPerUser.json()) as {
                    error: { code: string }
                }
            ).error.code,
        ).toBe("validation_failed")

        const perUserRows = await withClient(async (client) => {
            const result = await client.query<{
                user_id: string | null
                status: string
            }>(
                `SELECT user_id, status FROM discount_vouchers
                  WHERE campaign_id = $1`,
                [perUserCampaign],
            )
            return result.rows
        })
        expect(perUserRows.filter((row) => row.status === "claimed")).toHaveLength(1)
        expect(
            perUserRows.filter((row) => row.status === "available"),
        ).toHaveLength(1)

        const lastVoucher = await claimCampaign(
            secondUser,
            inventoryCampaign,
            randomUUID(),
        )
        expect(lastVoucher.status).toBe(200)

        const overInventory = await claimCampaign(
            firstUser,
            inventoryCampaign,
            randomUUID(),
        )
        expect(overInventory.status).toBe(422)
        expect(
            (
                (await overInventory.json()) as {
                    error: { code: string }
                }
            ).error.code,
        ).toBe("validation_failed")

        const inventoryRows = await withClient(async (client) => {
            const result = await client.query<{
                user_id: string | null
                status: string
            }>(
                `SELECT user_id, status FROM discount_vouchers
                  WHERE campaign_id = $1`,
                [inventoryCampaign],
            )
            return result.rows
        })
        expect(inventoryRows).toEqual([
            { user_id: secondUser, status: "claimed" },
        ])
    }, 20_000)

    test("a campaign never issues more claims than its max redemptions", async () => {
        const owner = await createUser("Campaign Owner")
        const firstUser = await createUser("Capped User One")
        const secondUser = await createUser("Capped User Two")
        const cafe = await createCafe()
        const campaignId = await createCampaign({
            cafeId: cafe,
            createdBy: owner,
            maxPerUser: 5,
            maxRedemptions: 1,
        })
        // Even if more vouchers exist than the campaign allows, only one may be claimed.
        await createVoucher(campaignId)
        await createVoucher(campaignId)

        const app = buildApp()
        const claim = (userId: string) =>
            app.handle(
                new Request(
                    `http://localhost/v1/discounts/campaigns/${campaignId}/claim`,
                    {
                        method: "POST",
                        headers: {
                            "x-test-user": userId,
                            "idempotency-key": randomUUID(),
                        },
                    },
                ),
            )

        const first = await claim(firstUser)
        expect(first.status).toBe(200)
        const second = await claim(secondUser)
        expect(second.status).toBe(422)
        expect(
            ((await second.json()) as { error: { code: string } }).error.code,
        ).toBe("validation_failed")

        const rows = await withClient(async (client) => {
            const result = await client.query<{ status: string }>(
                `SELECT status FROM discount_vouchers WHERE campaign_id = $1`,
                [campaignId],
            )
            return result.rows
        })
        expect(rows.filter((row) => row.status === "claimed")).toHaveLength(1)
        expect(rows.filter((row) => row.status === "available")).toHaveLength(1)
    }, 20_000)

    test("an unauthenticated caller cannot claim", async () => {
        const owner = await createUser("Campaign Owner")
        const cafe = await createCafe()
        const campaignId = await createCampaign({ cafeId: cafe, createdBy: owner })
        const code = await createVoucher(campaignId)
        const app = buildApp()

        const campaignClaim = await app.handle(
            new Request(
                `http://localhost/v1/discounts/campaigns/${campaignId}/claim`,
                { method: "POST" },
            ),
        )
        expect(campaignClaim.status).toBe(401)
        expect(
            (
                (await campaignClaim.json()) as {
                    error: { code: string }
                }
            ).error.code,
        ).toBe("unauthenticated")

        const codeClaim = await app.handle(
            new Request("http://localhost/v1/discounts/vouchers/claim", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ code }),
            }),
        )
        expect(codeClaim.status).toBe(401)
        expect(
            (
                (await codeClaim.json()) as {
                    error: { code: string }
                }
            ).error.code,
        ).toBe("unauthenticated")

        const bodylessCodeClaim = await app.handle(
            new Request("http://localhost/v1/discounts/vouchers/claim", {
                method: "POST",
            }),
        )
        expect(bodylessCodeClaim.status).toBe(401)
        expect(
            (
                (await bodylessCodeClaim.json()) as {
                    error: { code: string }
                }
            ).error.code,
        ).toBe("unauthenticated")

        const rows = await withClient(async (client) => {
            const result = await client.query<{ status: string }>(
                `SELECT status FROM discount_vouchers WHERE campaign_id = $1`,
                [campaignId],
            )
            return result.rows
        })
        expect(rows).toEqual([{ status: "available" }])
    }, 20_000)
})
