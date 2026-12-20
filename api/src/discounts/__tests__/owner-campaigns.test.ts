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
        await client.query("SELECT 1 FROM voucher_redemption_logs LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl && !process.env.DATABASE_URL) {
    process.env.DATABASE_URL = liveDatabaseUrl
}

const { createApp } = await import("../../app")

type ErrorBody = {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
        retryable: boolean
    }
}

function errorOf(body: unknown): ErrorBody["error"] {
    return (body as ErrorBody).error
}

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
        resolveSession: async (request: Request) => {
            const userId = request.headers.get("x-test-user")
            if (!userId) return null
            return {
                id: `session-${userId}`,
                userId,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.test`,
                    name: userId,
                    image: null,
                },
            }
        },
    })
}

type App = ReturnType<typeof buildApp>

function authed(
    userId?: string,
    options: { method?: string; body?: unknown } = {},
): RequestInit {
    const headers: Record<string, string> = {}
    if (userId) headers["x-test-user"] = userId
    if (options.body !== undefined) headers["content-type"] = "application/json"
    return {
        method: options.method,
        headers,
        body:
            options.body === undefined
                ? undefined
                : typeof options.body === "string"
                  ? options.body
                  : JSON.stringify(options.body),
    }
}

async function call(
    app: App,
    path: string,
    request: RequestInit = {},
): Promise<{ response: Response; body: any }> {
    const response = await app.handle(
        new Request(`http://localhost${path}`, request),
    )
    const text = await response.text()
    return { response, body: text ? JSON.parse(text) : null }
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []

async function createUser(
    role: "user" | "writer" | "moderator" | "admin" = "user",
): Promise<string> {
    const id = randomUUID()
    createdUserIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, moderator_regions)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                id,
                `Owner Campaign Test ${id.slice(0, 8)}`,
                `${id}@example.test`,
                `owner_campaign_${id.replace(/-/g, "").slice(-12)}`,
                role,
                null,
            ],
        )
    })
    return id
}

async function createCafe(options: {
    ownerIds?: string[]
    isTest?: boolean
} = {}): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `owner-campaign-cafe-${id}`
    createdCafeIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality,
                 province, region, price_level, owner_ids, is_test,
                 is_active, is_published)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'mid', $8, $9, true, true)`,
            [
                id,
                `Owner Campaign Cafe ${id.slice(0, 8)}`,
                slug,
                "123 Test Street",
                "Manila",
                "Metro Manila",
                "NCR",
                options.ownerIds ?? [],
                options.isTest ?? false,
            ],
        )
    })
    return { id, slug }
}

async function createCampaignFixture(options: {
    cafeId: string
    createdBy: string
    name?: string
    discountType?: "percentage" | "fixed_amount" | "free_item"
    discountValue?: number
    maxRedemptions?: number
    maxPerUser?: number
    codePrefix?: string
    status?: "draft" | "active" | "paused" | "expired" | "archived"
    endDate?: Date
}): Promise<{ id: string; endDate: Date }> {
    const id = randomUUID()
    const now = new Date()
    const endDate =
        options.endDate ?? new Date(now.getTime() + 24 * 60 * 60 * 1000)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO discount_campaigns
                (id, cafe_id, name, description, discount_type, discount_value,
                 max_redemptions, max_per_user, code_prefix, start_date,
                 end_date, status, is_public, qr_code_enabled,
                 terms_and_conditions, created_by)
             VALUES
                ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                 true, true, $13, $14)`,
            [
                id,
                options.cafeId,
                options.name ?? "Fixture Campaign",
                "Fixture campaign for owner voucher tests",
                options.discountType ?? "percentage",
                options.discountValue ?? 20,
                options.maxRedemptions ?? 5,
                options.maxPerUser ?? 1,
                options.codePrefix ?? "FIXTURE",
                new Date(now.getTime() - 60 * 60 * 1000),
                endDate,
                options.status ?? "active",
                "One per customer",
                options.createdBy,
            ],
        )
    })
    return { id, endDate }
}

async function createVoucherFixture(options: {
    campaignId: string
    code?: string
    status?: "available" | "claimed" | "redeemed" | "expired" | "cancelled"
    userId?: string | null
    expiresAt?: Date
}): Promise<{ id: string; code: string }> {
    const id = randomUUID()
    const code =
        options.code ??
        `FIXTURE-${randomUUID().slice(0, 4).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`
    const status = options.status ?? "available"
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO discount_vouchers
                (id, campaign_id, code, user_id, status, claimed_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
                id,
                options.campaignId,
                code,
                options.userId ?? null,
                status,
                status === "available" ? null : new Date(),
                options.expiresAt ??
                    new Date(Date.now() + 24 * 60 * 60 * 1000),
            ],
        )
    })
    return { id, code }
}

async function scalar<T>(
    sql: string,
    params: unknown[] = [],
): Promise<T | null> {
    const result = await withClient(async (client) => {
        const rows = await client.query(sql, params)
        return rows.rows[0] ?? null
    })
    if (!result) return null
    const first = Object.values(result)[0]
    return first as T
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

describe.skipIf(liveDatabaseUrl === null)(
    "owner campaigns and vouchers",
    () => {
        test("an owner creates, edits and deletes a campaign on their own cafe and is refused another's", async () => {
            const app = buildApp()
            const owner = await createUser()
            const otherOwner = await createUser()
            const cafe = await createCafe({ ownerIds: [owner] })
            const otherCafe = await createCafe({ ownerIds: [otherOwner] })

            const now = Date.now()
            const createBody = {
                name: "Opening Offer",
                description: "20% off first drink",
                discount_type: "percentage",
                discount_value: 20,
                max_redemptions: 5,
                max_per_user: 2,
                code_prefix: "OPENING",
                start_date: new Date(now - 60 * 60 * 1000).toISOString(),
                end_date: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
                is_public: true,
                qr_code_enabled: true,
                terms_and_conditions: "One per visit",
            }

            const anonymousList = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
            )
            expect(anonymousList.response.status).toBe(401)
            expect(errorOf(anonymousList.body).code).toBe("unauthenticated")

            const refusedList = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
                authed(otherOwner),
            )
            expect(refusedList.response.status).toBe(403)
            expect(errorOf(refusedList.body).code).toBe("forbidden")

            const ownerList = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
                authed(owner),
            )
            expect(ownerList.response.status).toBe(200)
            expect(ownerList.body.campaigns).toEqual([])

            const anonymousCreate = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
                authed(undefined, { method: "POST", body: createBody }),
            )
            expect(anonymousCreate.response.status).toBe(401)

            const refusedCreate = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
                authed(otherOwner, { method: "POST", body: createBody }),
            )
            expect(refusedCreate.response.status).toBe(403)

            const created = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
                authed(owner, { method: "POST", body: createBody }),
            )
            expect(created.response.status).toBe(201)
            const campaignId: string = created.body.id
            expect(typeof campaignId).toBe("string")
            expect(created.body.id).toBe(created.body.campaign.id)
            expect(created.body.campaign.name).toBe("Opening Offer")
            expect(created.body.campaign.status).toBe("draft")
            expect(created.body.campaign.cafe_id).toBe(cafe.id)
            expect(created.body.campaign.discount_value).toBe(20)
            expect(created.body.campaign.created_by).toBe(owner)

            const storedCreatedBy = await scalar<string>(
                `SELECT created_by FROM discount_campaigns WHERE id = $1`,
                [campaignId],
            )
            expect(storedCreatedBy).toBe(owner)

            const rejectedEdit = await call(
                app,
                `/v1/discounts/campaigns/${campaignId}`,
                authed(otherOwner, {
                    method: "PATCH",
                    body: { name: "Hijacked" },
                }),
            )
            expect(rejectedEdit.response.status).toBe(403)
            expect(errorOf(rejectedEdit.body).code).toBe("forbidden")

            const anonymousEdit = await call(
                app,
                `/v1/discounts/campaigns/${campaignId}`,
                authed(undefined, {
                    method: "PATCH",
                    body: { name: "Hijacked" },
                }),
            )
            expect(anonymousEdit.response.status).toBe(401)

            const edited = await call(
                app,
                `/v1/discounts/campaigns/${campaignId}`,
                authed(owner, {
                    method: "PATCH",
                    body: {
                        name: "Updated Offer",
                        description: "Updated terms",
                        status: "active",
                        max_redemptions: 7,
                    },
                }),
            )
            expect(edited.response.status).toBe(200)
            expect(edited.body.name).toBe("Updated Offer")
            expect(edited.body.status).toBe("active")
            expect(edited.body.max_redemptions).toBe(7)
            expect(
                await scalar<string>(
                    `SELECT name FROM discount_campaigns WHERE id = $1`,
                    [campaignId],
                ),
            ).toBe("Updated Offer")
            expect(
                await scalar<number>(
                    `SELECT max_redemptions FROM discount_campaigns WHERE id = $1`,
                    [campaignId],
                ),
            ).toBe(7)

            const listed = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
                authed(owner),
            )
            expect(listed.response.status).toBe(200)
            expect(
                listed.body.campaigns.map((row: { id: string }) => row.id),
            ).toEqual([campaignId])
            expect(listed.body.stats.total_vouchers).toBe(0)

            const generated = await call(
                app,
                `/v1/discounts/campaigns/${campaignId}/vouchers`,
                authed(owner, { method: "POST", body: { count: 1 } }),
            )
            expect(generated.response.status).toBe(201)
            const voucherId = generated.body.vouchers[0].id as string

            const rejectedDelete = await call(
                app,
                `/v1/discounts/campaigns/${campaignId}`,
                authed(otherOwner, { method: "DELETE" }),
            )
            expect(rejectedDelete.response.status).toBe(403)

            const anonymousDelete = await call(
                app,
                `/v1/discounts/campaigns/${campaignId}`,
                authed(undefined, { method: "DELETE" }),
            )
            expect(anonymousDelete.response.status).toBe(401)

            const deleted = await call(
                app,
                `/v1/discounts/campaigns/${campaignId}`,
                authed(owner, { method: "DELETE" }),
            )
            expect(deleted.response.status).toBe(200)
            expect(deleted.body.deleted).toBe(true)
            expect(deleted.body.status).toBe("archived")
            expect(deleted.body.campaign.status).toBe("archived")
            expect(
                await scalar<string>(
                    `SELECT status FROM discount_campaigns WHERE id = $1`,
                    [campaignId],
                ),
            ).toBe("archived")
            expect(
                await scalar<string>(
                    `SELECT status FROM discount_vouchers WHERE id = $1`,
                    [voucherId],
                ),
            ).toBe("cancelled")

            // A non-owner's own cafe is independent, and a missing campaign is not found.
            const otherList = await call(
                app,
                `/v1/cafes/${otherCafe.slug}/campaigns`,
                authed(otherOwner),
            )
            expect(otherList.response.status).toBe(200)
            expect(otherList.body.campaigns).toEqual([])

            const missing = await call(
                app,
                `/v1/discounts/campaigns/${randomUUID()}`,
                authed(owner, { method: "PATCH", body: { name: "Nope" } }),
            )
            expect(missing.response.status).toBe(404)
        }, 30_000)

        test("generating vouchers produces unique codes and respects the campaign's limits", async () => {
            const app = buildApp()
            const owner = await createUser()
            const otherOwner = await createUser()
            const cafe = await createCafe({ ownerIds: [owner] })
            const campaign = await createCampaignFixture({
                cafeId: cafe.id,
                createdBy: owner,
                maxRedemptions: 3,
                codePrefix: "LIMIT",
                status: "draft",
            })

            const anonymous = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(undefined, { method: "POST", body: { count: 1 } }),
            )
            expect(anonymous.response.status).toBe(401)

            const refused = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(otherOwner, { method: "POST", body: { count: 1 } }),
            )
            expect(refused.response.status).toBe(403)

            const first = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(owner, { method: "POST", body: { count: 2 } }),
            )
            expect(first.response.status).toBe(201)
            expect(first.body.vouchers).toHaveLength(2)
            const firstCodes = first.body.vouchers.map(
                (voucher: { code: string }) => voucher.code,
            ) as string[]
            expect(new Set(firstCodes).size).toBe(2)
            for (const code of firstCodes) {
                expect(code.startsWith("LIMIT-")).toBe(true)
            }
            for (const voucher of first.body.vouchers as Array<{
                status: string
                expires_at: string | null
            }>) {
                expect(voucher.status).toBe("available")
                expect(voucher.expires_at).toBeString()
            }
            expect(
                await scalar<string>(
                    `SELECT status FROM discount_campaigns WHERE id = $1`,
                    [campaign.id],
                ),
            ).toBe("active")

            const overLimit = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(owner, { method: "POST", body: { count: 2 } }),
            )
            expect(overLimit.response.status).toBe(422)
            expect(errorOf(overLimit.body).code).toBe("validation_failed")

            const final = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(owner, { method: "POST", body: { count: 1 } }),
            )
            expect(final.response.status).toBe(201)
            const allCodes = [...firstCodes, final.body.vouchers[0].code as string]
            expect(new Set(allCodes).size).toBe(3)
            expect(
                await scalar<number>(
                    `SELECT count(*)::int FROM discount_vouchers WHERE campaign_id = $1`,
                    [campaign.id],
                ),
            ).toBe(3)

            const exceed = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(owner, { method: "POST", body: { count: 1 } }),
            )
            expect(exceed.response.status).toBe(422)

            const invalidCount = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(owner, { method: "POST", body: { count: 0 } }),
            )
            expect(invalidCount.response.status).toBe(422)

            const listed = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(owner),
            )
            expect(listed.response.status).toBe(200)
            expect(listed.body.total).toBe(3)
            expect(
                new Set(
                    listed.body.vouchers.map(
                        (voucher: { code: string }) => voucher.code,
                    ),
                ).size,
            ).toBe(3)

            const refusedList = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/vouchers`,
                authed(otherOwner),
            )
            expect(refusedList.response.status).toBe(403)
        }, 30_000)

        test("looking up a voucher by code is refused for a code belonging to another cafe", async () => {
            const app = buildApp()
            const ownerA = await createUser()
            const ownerB = await createUser()
            const cafeA = await createCafe({ ownerIds: [ownerA] })
            const cafeB = await createCafe({ ownerIds: [ownerB] })
            const campaignA = await createCampaignFixture({
                cafeId: cafeA.id,
                createdBy: ownerA,
            })
            const campaignB = await createCampaignFixture({
                cafeId: cafeB.id,
                createdBy: ownerB,
            })
            const voucherA = await createVoucherFixture({
                campaignId: campaignA.id,
                code: "LOOOK-AAAA-BBBB",
                status: "claimed",
                userId: ownerB,
            })
            const voucherB = await createVoucherFixture({
                campaignId: campaignB.id,
                code: "LOOOK-CCCC-DDDD",
                status: "available",
            })

            const anonymous = await call(
                app,
                `/v1/discounts/vouchers/lookup?code=${voucherA.code}`,
            )
            expect(anonymous.response.status).toBe(401)

            const otherCafeLookup = await call(
                app,
                `/v1/discounts/vouchers/lookup?code=${voucherA.code}`,
                authed(ownerB),
            )
            expect(otherCafeLookup.response.status).toBe(403)
            expect(errorOf(otherCafeLookup.body).code).toBe("forbidden")

            const ownLookup = await call(
                app,
                `/v1/discounts/vouchers/lookup?code=${voucherA.code.toLowerCase()}`,
                authed(ownerA),
            )
            expect(ownLookup.response.status).toBe(200)
            expect(ownLookup.body.id).toBe(voucherA.id)
            expect(ownLookup.body.code).toBe(voucherA.code)
            expect(ownLookup.body.voucher.id).toBe(voucherA.id)
            expect(ownLookup.body.cafe_id).toBe(cafeA.id)
            expect(ownLookup.body.campaign_id).toBe(campaignA.id)

            const ownOther = await call(
                app,
                `/v1/discounts/vouchers/lookup?code=${voucherB.code}`,
                authed(ownerB),
            )
            expect(ownOther.response.status).toBe(200)
            expect(ownOther.body.id).toBe(voucherB.id)

            const unknown = await call(
                app,
                `/v1/discounts/vouchers/lookup?code=LOOOK-NOPE-NOPE`,
                authed(ownerA),
            )
            expect(unknown.response.status).toBe(404)
            expect(errorOf(unknown.body).code).toBe("not_found")

            const missingCode = await call(
                app,
                `/v1/discounts/vouchers/lookup`,
                authed(ownerA),
            )
            expect(missingCode.response.status).toBe(422)
            expect(errorOf(missingCode.body).code).toBe("validation_failed")
        }, 30_000)

        test("redeeming a voucher succeeds once and is refused a second time", async () => {
            const app = buildApp()
            const owner = await createUser()
            const otherOwner = await createUser()
            const holder = await createUser()
            const cafe = await createCafe({ ownerIds: [owner] })
            const campaign = await createCampaignFixture({
                cafeId: cafe.id,
                createdBy: owner,
            })
            const voucher = await createVoucherFixture({
                campaignId: campaign.id,
                status: "claimed",
                userId: holder,
            })

            const anonymous = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/redeem`,
                authed(undefined, { method: "POST", body: {} }),
            )
            expect(anonymous.response.status).toBe(401)

            const refused = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/redeem`,
                authed(otherOwner, { method: "POST", body: {} }),
            )
            expect(refused.response.status).toBe(403)
            expect(errorOf(refused.body).code).toBe("forbidden")

            const first = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/redeem`,
                authed(owner, {
                    method: "POST",
                    body: {
                        redemption_method: "manual_entry",
                        notes: "Redeemed at the counter",
                    },
                }),
            )
            expect(first.response.status).toBe(200)
            expect(first.body.status).toBe("redeemed")
            expect(first.body.voucher.status).toBe("redeemed")
            expect(first.body.redeemed_by).toBe(owner)
            expect(first.body.redeemed_at).toBeString()
            expect(first.body.redemption_log_id).toBeString()

            expect(
                await scalar<string>(
                    `SELECT status FROM discount_vouchers WHERE id = $1`,
                    [voucher.id],
                ),
            ).toBe("redeemed")
            expect(
                await scalar<string>(
                    `SELECT redeemed_by_cafe_id FROM discount_vouchers WHERE id = $1`,
                    [voucher.id],
                ),
            ).toBe(cafe.id)
            expect(
                await scalar<number>(
                    `SELECT count(*)::int FROM voucher_redemption_logs WHERE voucher_id = $1`,
                    [voucher.id],
                ),
            ).toBe(1)
            // The database trigger owns this counter; the API never writes it.
            expect(
                await scalar<number>(
                    `SELECT current_redemptions FROM discount_campaigns WHERE id = $1`,
                    [campaign.id],
                ),
            ).toBe(1)

            const second = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/redeem`,
                authed(owner, { method: "POST", body: {} }),
            )
            expect(second.response.status).toBe(409)
            expect(errorOf(second.body).code).toBe("conflict")

            expect(
                await scalar<string>(
                    `SELECT status FROM discount_vouchers WHERE id = $1`,
                    [voucher.id],
                ),
            ).toBe("redeemed")
            expect(
                await scalar<number>(
                    `SELECT count(*)::int FROM voucher_redemption_logs WHERE voucher_id = $1`,
                    [voucher.id],
                ),
            ).toBe(1)
            expect(
                await scalar<number>(
                    `SELECT current_redemptions FROM discount_campaigns WHERE id = $1`,
                    [campaign.id],
                ),
            ).toBe(1)
        }, 30_000)

        test("cancelling a voucher prevents it being redeemed", async () => {
            const app = buildApp()
            const owner = await createUser()
            const otherOwner = await createUser()
            const holder = await createUser()
            const cafe = await createCafe({ ownerIds: [owner] })
            const campaign = await createCampaignFixture({
                cafeId: cafe.id,
                createdBy: owner,
            })
            const voucher = await createVoucherFixture({
                campaignId: campaign.id,
                status: "claimed",
                userId: holder,
            })

            const anonymous = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/cancel`,
                authed(undefined, { method: "POST" }),
            )
            expect(anonymous.response.status).toBe(401)

            const refused = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/cancel`,
                authed(otherOwner, { method: "POST" }),
            )
            expect(refused.response.status).toBe(403)
            expect(errorOf(refused.body).code).toBe("forbidden")

            const cancelled = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/cancel`,
                authed(owner, { method: "POST" }),
            )
            expect(cancelled.response.status).toBe(200)
            expect(cancelled.body.cancelled).toBe(true)
            expect(cancelled.body.status).toBe("cancelled")
            expect(cancelled.body.voucher.status).toBe("cancelled")
            expect(
                await scalar<string>(
                    `SELECT status FROM discount_vouchers WHERE id = $1`,
                    [voucher.id],
                ),
            ).toBe("cancelled")

            const redeem = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/redeem`,
                authed(owner, { method: "POST", body: {} }),
            )
            expect(redeem.response.status).toBe(409)
            expect(errorOf(redeem.body).code).toBe("conflict")
            expect(
                await scalar<string>(
                    `SELECT status FROM discount_vouchers WHERE id = $1`,
                    [voucher.id],
                ),
            ).toBe("cancelled")
            expect(
                await scalar<number>(
                    `SELECT count(*)::int FROM voucher_redemption_logs WHERE voucher_id = $1`,
                    [voucher.id],
                ),
            ).toBe(0)
            expect(
                await scalar<number>(
                    `SELECT current_redemptions FROM discount_campaigns WHERE id = $1`,
                    [campaign.id],
                ),
            ).toBe(0)

            // Cancelling an already-cancelled voucher is idempotent.
            const again = await call(
                app,
                `/v1/discounts/vouchers/${voucher.id}/cancel`,
                authed(owner, { method: "POST" }),
            )
            expect(again.response.status).toBe(200)
            expect(again.body.status).toBe("cancelled")
        }, 30_000)

        test("the redemption log records who redeemed what and when", async () => {
            const app = buildApp()
            const owner = await createUser()
            const otherOwner = await createUser()
            const firstHolder = await createUser()
            const secondHolder = await createUser()
            const cafe = await createCafe({ ownerIds: [owner] })
            const campaign = await createCampaignFixture({
                cafeId: cafe.id,
                createdBy: owner,
                discountType: "fixed_amount",
                discountValue: 50,
            })
            const firstVoucher = await createVoucherFixture({
                campaignId: campaign.id,
                status: "claimed",
                userId: firstHolder,
            })
            const secondVoucher = await createVoucherFixture({
                campaignId: campaign.id,
                status: "claimed",
                userId: secondHolder,
            })

            const before = Date.now()
            const firstRedeem = await call(
                app,
                `/v1/discounts/vouchers/${firstVoucher.id}/redeem`,
                authed(owner, {
                    method: "POST",
                    body: {
                        redemption_method: "qr_scan",
                        notes: "First redemption",
                    },
                }),
            )
            expect(firstRedeem.response.status).toBe(200)
            const secondRedeem = await call(
                app,
                `/v1/discounts/vouchers/${secondVoucher.id}/redeem`,
                authed(owner, {
                    method: "POST",
                    body: {
                        redemption_method: "manual_entry",
                        notes: "Second redemption",
                    },
                }),
            )
            expect(secondRedeem.response.status).toBe(200)
            const after = Date.now()

            const anonymousLogs = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/redemptions`,
            )
            expect(anonymousLogs.response.status).toBe(401)

            const refusedLogs = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/redemptions`,
                authed(otherOwner),
            )
            expect(refusedLogs.response.status).toBe(403)

            const logsResponse = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}/redemptions`,
                authed(owner),
            )
            expect(logsResponse.response.status).toBe(200)
            expect(logsResponse.body.total).toBe(2)
            expect(logsResponse.body.logs).toHaveLength(2)

            const logs = logsResponse.body.logs as Array<
                Record<string, unknown>
            >
            const firstLog = logs.find(
                (log) => log.voucher_id === firstVoucher.id,
            )!
            expect(firstLog).toBeDefined()
            expect(firstLog.code).toBe(firstVoucher.code)
            expect(firstLog.redeemed_by).toBe(owner)
            expect(firstLog.user_id).toBe(firstHolder)
            expect(firstLog.cafe_id).toBe(cafe.id)
            expect(firstLog.campaign_id).toBe(campaign.id)
            expect(firstLog.discount_type).toBe("fixed_amount")
            expect(firstLog.discount_value).toBe(50)
            expect(firstLog.redemption_method).toBe("qr_scan")
            expect(firstLog.notes).toBe("First redemption")
            expect(typeof firstLog.voucher_id).toBe("string")
            expect(typeof firstLog.id).toBe("string")
            const createdAt = Date.parse(String(firstLog.created_at))
            expect(Number.isNaN(createdAt)).toBe(false)
            expect(createdAt).toBeGreaterThanOrEqual(before - 1000)
            expect(createdAt).toBeLessThanOrEqual(after + 1000)
            expect(firstLog.redeemed_at).toBe(firstLog.created_at)

            const secondLog = logs.find(
                (log) => log.voucher_id === secondVoucher.id,
            )!
            expect(secondLog).toBeDefined()
            expect(secondLog.redeemed_by).toBe(owner)
            expect(secondLog.user_id).toBe(secondHolder)
            expect(secondLog.redemption_method).toBe("manual_entry")
            expect(secondLog.code).toBe(secondVoucher.code)

            expect(
                await scalar<number>(
                    `SELECT current_redemptions FROM discount_campaigns WHERE id = $1`,
                    [campaign.id],
                ),
            ).toBe(2)
        }, 30_000)

        test("staff may manage campaigns without being listed as an owner", async () => {
            const app = buildApp()
            const owner = await createUser()
            const admin = await createUser("admin")
            const cafe = await createCafe({ ownerIds: [owner] })
            const campaign = await createCampaignFixture({
                cafeId: cafe.id,
                createdBy: owner,
            })

            const list = await call(
                app,
                `/v1/cafes/${cafe.slug}/campaigns`,
                authed(admin),
            )
            expect(list.response.status).toBe(200)
            expect(
                list.body.campaigns.map((row: { id: string }) => row.id),
            ).toEqual([campaign.id])

            const edited = await call(
                app,
                `/v1/discounts/campaigns/${campaign.id}`,
                authed(admin, {
                    method: "PATCH",
                    body: { name: "Admin Rename" },
                }),
            )
            expect(edited.response.status).toBe(200)
            expect(edited.body.name).toBe("Admin Rename")
        }, 30_000)
    },
)
