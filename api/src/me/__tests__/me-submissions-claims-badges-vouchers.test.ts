import { afterEach, beforeEach, describe, expect, test } from "bun:test"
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
        for (const table of [
            "user",
            "cafes",
            "cafe_edit_suggestions",
            "menu_item_suggestions",
            "cafe_claims",
            "owner_verification_requests",
            "mall_cafe_verifications",
            "badge_definitions",
            "user_badges",
            "discount_campaigns",
            "discount_vouchers",
            "cafe_visits",
        ]) {
            await client.query(`SELECT 1 FROM ${table} LIMIT 0`)
        }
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

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown> }
    request_id: string
    server_time: string
}

interface TestUser {
    id: string
    username: string
    role: "user" | "admin" | "moderator"
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdBadgeIds: string[] = []
const createdCampaignIds: string[] = []
const createdVoucherIds: string[] = []
let client: Client | null = null

async function dbClient(): Promise<Client> {
    if (!client) {
        client = new Client({ connectionString: liveDatabaseUrl! })
        await client.connect()
    }
    return client
}

async function createUser(options: { role?: "user" | "admin" | "moderator" } = {}): Promise<TestUser> {
    const id = randomUUID()
    const username = `t38_${id.replace(/-/g, "").slice(-14)}`
    const role = options.role ?? "user"
    const db = await dbClient()
    await db.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, $5, false, true)`,
        [id, `Ticket 38 ${id.slice(0, 8)}`, `${username}@example.com`, username, role],
    )
    createdUserIds.push(id)
    return { id, username, role }
}

async function createCafe(options: {
    contributorId?: string | null
    isPublished?: boolean
    region?: string
    name?: string
} = {}): Promise<{ id: string; name: string; slug: string }> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(-12)
    const name = options.name ?? `Cafe ${suffix}`
    const slug = `t38-cafe-${suffix}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, is_test, is_published, is_active, contributor_id)
         VALUES ($1, $2, $3, '1 Test Street', 'Manila', 'Metro Manila', $4,
                 'budget', false, $5, true, $6)`,
        [id, name, slug, options.region ?? "NCR", options.isPublished ?? true, options.contributorId ?? null],
    )
    createdCafeIds.push(id)
    return { id, name, slug }
}

async function createBadgeDefinition(name = `Ticket 38 Badge ${randomUUID().slice(0, 8)}`): Promise<string> {
    const id = randomUUID()
    const db = await dbClient()
    await db.query(
        `INSERT INTO badge_definitions
            (id, name, description, image_url, category, rarity)
         VALUES ($1, $2, 'A test badge', 'https://cdn.test/badge.png', 'achievement', 'common')`,
        [id, name],
    )
    createdBadgeIds.push(id)
    return id
}

async function ensureNamedBadge(name: string): Promise<{ id: string; name: string }> {
    const db = await dbClient()
    const existing = await db.query(
        "SELECT id, name FROM badge_definitions WHERE name = $1 LIMIT 1",
        [name],
    )
    if (existing.rows[0]) {
        return { id: String(existing.rows[0].id), name }
    }
    const id = randomUUID()
    await db.query(
        `INSERT INTO badge_definitions
            (id, name, description, image_url, category, rarity)
         VALUES ($1, $2, 'A test badge', 'https://cdn.test/badge.png', 'achievement', 'common')`,
        [id, name],
    )
    createdBadgeIds.push(id)
    return { id, name }
}

async function seedBadgeAward(userId: string, badgeId: string, awardedAt = new Date()): Promise<string> {
    const id = randomUUID()
    const db = await dbClient()
    await db.query(
        `INSERT INTO user_badges (id, user_id, badge_id, awarded_at)
         VALUES ($1, $2, $3, $4)`,
        [id, userId, badgeId, awardedAt],
    )
    return id
}

async function seedEditSuggestion(
    userId: string,
    cafeId: string,
    options: { createdAt?: Date; status?: string } = {},
): Promise<string> {
    const id = randomUUID()
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafe_edit_suggestions
            (id, cafe_id, user_id, suggested_changes, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [
            id,
            cafeId,
            userId,
            JSON.stringify({ name: `Suggested ${id.slice(0, 5)}` }),
            options.status ?? "pending",
            options.createdAt ?? new Date(),
        ],
    )
    return id
}

async function seedMenuSuggestion(
    userId: string,
    cafeId: string,
    options: { createdAt?: Date; status?: string } = {},
): Promise<string> {
    const id = randomUUID()
    const db = await dbClient()
    await db.query(
        `INSERT INTO menu_item_suggestions
            (id, cafe_id, user_id, type, suggested_data, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'add', $4, $5, $6, $6)`,
        [
            id,
            cafeId,
            userId,
            JSON.stringify({ name: "Latte", category: "Coffee", price: 150 }),
            options.status ?? "pending",
            options.createdAt ?? new Date(),
        ],
    )
    return id
}

async function seedClaim(
    userId: string,
    cafeId: string,
    options: { status?: string; createdAt?: Date } = {},
): Promise<string> {
    const id = randomUUID()
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafe_claims
            (id, cafe_id, user_id, proof_text, status, created_at)
         VALUES ($1, $2, $3, 'I run this cafe', $4, $5)`,
        [id, cafeId, userId, options.status ?? "pending", options.createdAt ?? new Date()],
    )
    return id
}

async function seedVerification(
    userId: string,
    cafeId: string,
    options: { status?: string; createdAt?: Date } = {},
): Promise<string> {
    const id = randomUUID()
    const db = await dbClient()
    await db.query(
        `INSERT INTO owner_verification_requests
            (id, user_id, cafe_id, verification_type, notes, status, created_at)
         VALUES ($1, $2, $3, 'document', 'Business permit', $4, $5)`,
        [id, userId, cafeId, options.status ?? "pending", options.createdAt ?? new Date()],
    )
    return id
}

async function seedMallVerification(
    userId: string,
    cafeId: string,
    options: { status?: string; createdAt?: Date } = {},
): Promise<string> {
    const id = randomUUID()
    const db = await dbClient()
    await db.query(
        `INSERT INTO mall_cafe_verifications
            (id, cafe_id, submitted_by, verification_type, notes, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'owner', 'Mall tenant', $4, $5, $5)`,
        [id, cafeId, userId, options.status ?? "pending", options.createdAt ?? new Date()],
    )
    return id
}

async function seedVoucher(
    userId: string,
    cafeId: string,
    options: { status?: "claimed" | "redeemed"; code?: string; claimedAt?: Date } = {},
): Promise<{ voucherId: string; campaignId: string; code: string }> {
    const db = await dbClient()
    const campaignId = randomUUID()
    const voucherId = randomUUID()
    const code = options.code ?? `T38-${voucherId.slice(0, 8).toUpperCase()}`
    await db.query(
        `INSERT INTO discount_campaigns
            (id, cafe_id, name, discount_type, discount_value, max_redemptions,
             status, is_public, start_date, end_date, created_by)
         VALUES ($1, $2, 'Test campaign', 'percentage', 10, 100,
                 'active', true, now() - interval '1 day', now() + interval '30 days', $3)`,
        [campaignId, cafeId, userId],
    )
    createdCampaignIds.push(campaignId)
    await db.query(
        `INSERT INTO discount_vouchers
            (id, campaign_id, code, user_id, status, claimed_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + interval '30 days')`,
        [
            voucherId,
            campaignId,
            code,
            userId,
            options.status ?? "claimed",
            options.claimedAt ?? new Date(),
        ],
    )
    createdVoucherIds.push(voucherId)
    return { voucherId, campaignId, code }
}

async function seedVisit(userId: string, cafeId: string, visitedAt: Date): Promise<void> {
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), userId, cafeId, visitedAt],
    )
}

function makeApp() {
    const app = createApp({
        allowedOrigins: ["https://grounds.ph"],
        resolveSession: async (request: Request) => {
            const id = request.headers.get("x-test-user")
            if (!id) return null
            return {
                id,
                userId: id,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id,
                    email: `${id}@example.test`,
                    name: id,
                    image: null,
                },
            }
        },
    })
    async function request(
        method: string,
        path: string,
        user?: TestUser,
    ) {
        const headers: Record<string, string> = {}
        if (user) headers["x-test-user"] = user.id
        return app.handle(
            new Request(`http://localhost${path}`, { method, headers }),
        )
    }
    return { request }
}

type ListBody = {
    data: Array<Record<string, unknown>>
    page: { next_cursor: string | null; has_more: boolean; limit: number }
}

beforeEach(() => {
    createdUserIds.length = 0
    createdCafeIds.length = 0
    createdBadgeIds.length = 0
    createdCampaignIds.length = 0
    createdVoucherIds.length = 0
})

afterEach(async () => {
    if (!client || liveDatabaseUrl === null) return
    try {
        if (createdVoucherIds.length > 0) {
            await client.query("DELETE FROM discount_vouchers WHERE id = ANY($1::uuid[])", [createdVoucherIds])
        }
        if (createdCampaignIds.length > 0) {
            await client.query("DELETE FROM discount_campaigns WHERE id = ANY($1::uuid[])", [createdCampaignIds])
        }
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [createdCafeIds])
        }
        if (createdUserIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [createdUserIds])
        }
        if (createdBadgeIds.length > 0) {
            await client.query("DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])", [createdBadgeIds])
        }
    } finally {
        createdVoucherIds.length = 0
        createdCampaignIds.length = 0
        createdCafeIds.length = 0
        createdUserIds.length = 0
        createdBadgeIds.length = 0
    }
})

const LIST_PATHS = [
    "/v1/me/submissions",
    "/v1/me/suggestions",
    "/v1/me/menu-suggestions",
    "/v1/me/claims",
    "/v1/me/vouchers",
    "/v1/me/badges",
] as const

describe("me submissions, suggestions, claims, badges, vouchers", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "every list returns only the caller's own records and ignores caller-supplied user identifiers",
        async () => {
            const alice = await createUser()
            const bob = await createUser()
            const sharedCafe = await createCafe({ isPublished: true })
            const aliceSubmission = await createCafe({
                contributorId: alice.id,
                isPublished: false,
            })
            const bobSubmission = await createCafe({
                contributorId: bob.id,
                isPublished: false,
            })
            const aliceSuggestion = await seedEditSuggestion(alice.id, sharedCafe.id)
            const bobSuggestion = await seedEditSuggestion(bob.id, sharedCafe.id)
            const aliceMenuSuggestion = await seedMenuSuggestion(alice.id, sharedCafe.id)
            const bobMenuSuggestion = await seedMenuSuggestion(bob.id, sharedCafe.id)
            const aliceClaim = await seedClaim(alice.id, sharedCafe.id)
            const bobClaim = await seedClaim(bob.id, sharedCafe.id)
            const aliceVoucher = await seedVoucher(alice.id, sharedCafe.id)
            const bobVoucher = await seedVoucher(bob.id, sharedCafe.id)
            const badgeId = await createBadgeDefinition()
            const aliceBadge = await seedBadgeAward(alice.id, badgeId)
            const bobBadge = await seedBadgeAward(bob.id, badgeId)

            const expected: Record<string, { owns: string; foreign: string }> = {
                "/v1/me/submissions": { owns: aliceSubmission.id, foreign: bobSubmission.id },
                "/v1/me/suggestions": { owns: aliceSuggestion, foreign: bobSuggestion },
                "/v1/me/menu-suggestions": {
                    owns: aliceMenuSuggestion,
                    foreign: bobMenuSuggestion,
                },
                "/v1/me/claims": { owns: aliceClaim, foreign: bobClaim },
                "/v1/me/vouchers": { owns: aliceVoucher.voucherId, foreign: bobVoucher.voucherId },
                "/v1/me/badges": { owns: aliceBadge, foreign: bobBadge },
            }

            const { request } = makeApp()

            for (const path of LIST_PATHS) {
                const anonymous = await request("GET", path)
                expect(anonymous.status, `${path} anonymous`).toBe(401)
                expect(
                    ((await anonymous.json()) as ErrorEnvelope).error.code,
                    `${path} anonymous code`,
                ).toBe("unauthenticated")

                const response = await request(
                    "GET",
                    `${path}?user_id=${bob.id}&userId=${bob.id}`,
                    alice,
                )
                expect(response.status, path).toBe(200)
                const body = (await response.json()) as ListBody
                const ids = body.data.map((row) => String(row.id))
                expect(ids, path).toContain(expected[path]!.owns)
                expect(ids, path).not.toContain(expected[path]!.foreign)
                expect(body.page, path).toBeDefined()
            }
        },
        30_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a person's badges, vouchers and preferred region are readable",
        async () => {
            const alice = await createUser()
            const ncrCafeOne = await createCafe({ region: "NCR" })
            const ncrCafeTwo = await createCafe({ region: "NCR" })
            const visayasCafe = await createCafe({ region: "Region VII" })
            await seedVisit(alice.id, ncrCafeOne.id, new Date("2026-01-01T02:00:00Z"))
            await seedVisit(alice.id, ncrCafeTwo.id, new Date("2026-01-02T02:00:00Z"))
            await seedVisit(alice.id, visayasCafe.id, new Date("2026-01-03T02:00:00Z"))

            const voucher = await seedVoucher(alice.id, ncrCafeOne.id, {
                status: "claimed",
                code: "T38-READABLE",
            })
            const badge = await ensureNamedBadge("Scout")
            for (let index = 0; index < 5; index += 1) {
                await createCafe({ contributorId: alice.id, isPublished: true })
            }
            const seededBadgeId = await createBadgeDefinition()
            const seededAward = await seedBadgeAward(alice.id, seededBadgeId)

            const { request } = makeApp()

            const badges = await request("GET", "/v1/me/badges", alice)
            expect(badges.status).toBe(200)
            const badgesBody = (await badges.json()) as ListBody & {
                awarded_badges: string[]
            }
            const badgeIds = badgesBody.data.map((row) => String(row.id))
            expect(badgeIds).toContain(seededAward)
            expect(badgeIds.some((id) => {
                const row = badgesBody.data.find((entry) => String(entry.id) === id)
                const def = row?.badge as { id?: string } | undefined
                return def?.id === badge.id
            })).toBe(true)
            expect(badgesBody.awarded_badges).toContain("Scout")

            const again = await request("GET", "/v1/me/badges", alice)
            const againBody = (await again.json()) as { awarded_badges: string[] }
            expect(againBody.awarded_badges).toEqual([])

            const vouchers = await request("GET", "/v1/me/vouchers", alice)
            expect(vouchers.status).toBe(200)
            const voucherBody = (await vouchers.json()) as ListBody
            expect(voucherBody.data.map((row) => String(row.id))).toContain(voucher.voucherId)
            expect(voucherBody.data[0]?.code).toBe("T38-READABLE")
            expect(voucherBody.data[0]?.status).toBe("claimed")

            const region = await request("GET", "/v1/me/region", alice)
            expect(region.status).toBe(200)
            expect(await region.json()).toEqual({
                region: "NCR",
                preferred_region: "NCR",
            })
        },
        30_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a claim or verification status is readable by its submitter and by staff, and never by someone else",
        async () => {
            const claimant = await createUser()
            const other = await createUser()
            const admin = await createUser({ role: "admin" })
            const cafe = await createCafe({ isPublished: true })

            const claimId = await seedClaim(claimant.id, cafe.id, { status: "pending" })
            const verificationId = await seedVerification(claimant.id, cafe.id, {
                status: "approved",
            })
            const mallVerificationId = await seedMallVerification(claimant.id, cafe.id, {
                status: "verified",
            })

            const { request } = makeApp()

            const claimForClaimant = await request(
                "GET",
                `/v1/me/claims/cafe/${cafe.slug}`,
                claimant,
            )
            expect(claimForClaimant.status).toBe(200)
            const claimBody = (await claimForClaimant.json()) as Record<string, unknown>
            expect(claimBody.id).toBe(claimId)
            expect(claimBody.status).toBe("pending")

            const claimForOther = await request(
                "GET",
                `/v1/me/claims/cafe/${cafe.slug}`,
                other,
            )
            expect(claimForOther.status).toBe(404)

            const claimForStaff = await request(
                "GET",
                `/v1/me/claims/cafe/${cafe.slug}`,
                admin,
            )
            expect(claimForStaff.status).toBe(200)
            expect(((await claimForStaff.json()) as Record<string, unknown>).id).toBe(claimId)

            const verificationForClaimant = await request(
                "GET",
                `/v1/me/verifications/${cafe.slug}`,
                claimant,
            )
            expect(verificationForClaimant.status).toBe(200)
            const verificationBody =
                (await verificationForClaimant.json()) as Record<string, unknown>
            expect(verificationBody.id).toBe(verificationId)
            expect(verificationBody.status).toBe("approved")

            const verificationForOther = await request(
                "GET",
                `/v1/me/verifications/${cafe.slug}`,
                other,
            )
            expect(verificationForOther.status).toBe(404)

            const verificationForStaff = await request(
                "GET",
                `/v1/me/verifications/${cafe.slug}`,
                admin,
            )
            expect(verificationForStaff.status).toBe(200)
            expect(
                ((await verificationForStaff.json()) as Record<string, unknown>).id,
            ).toBe(verificationId)

            const mallForClaimant = await request(
                "GET",
                `/v1/me/mall-verifications/${cafe.slug}`,
                claimant,
            )
            expect(mallForClaimant.status).toBe(200)
            const mallBody = (await mallForClaimant.json()) as Record<string, unknown> & {
                verification?: Record<string, unknown>
            }
            expect(mallBody.id).toBe(mallVerificationId)
            expect(mallBody.status).toBe("verified")
            expect(mallBody.verification?.id).toBe(mallVerificationId)

            const mallForOther = await request(
                "GET",
                `/v1/me/mall-verifications/${cafe.slug}`,
                other,
            )
            expect(mallForOther.status).toBe(404)

            const mallForStaff = await request(
                "GET",
                `/v1/me/mall-verifications/${cafe.slug}`,
                admin,
            )
            expect(mallForStaff.status).toBe(200)
            expect(((await mallForStaff.json()) as Record<string, unknown>).id).toBe(
                mallVerificationId,
            )

            const anonymous = await request(
                "GET",
                `/v1/me/claims/cafe/${cafe.slug}`,
            )
            expect(anonymous.status).toBe(401)
            expect(((await anonymous.json()) as ErrorEnvelope).error.code).toBe(
                "unauthenticated",
            )

            const missingCafe = await request(
                "GET",
                "/v1/me/claims/cafe/t38-no-such-cafe",
                claimant,
            )
            expect(missingCafe.status).toBe(404)
        },
        30_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "an empty list is an empty list, not an error",
        async () => {
            const alice = await createUser()
            const { request } = makeApp()

            for (const path of LIST_PATHS) {
                const response = await request("GET", path, alice)
                expect(response.status, path).toBe(200)
                const body = (await response.json()) as ListBody
                expect(body.data, path).toEqual([])
                expect(body.page.has_more, path).toBe(false)
                expect(body.page.next_cursor, path).toBeNull()
            }

            const region = await request("GET", "/v1/me/region", alice)
            expect(region.status).toBe(200)
            expect(await region.json()).toEqual({
                region: null,
                preferred_region: null,
            })
        },
        30_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "lists page with a stable cursor and reject a cursor from another sort",
        async () => {
            const alice = await createUser()
            const older = await createCafe({
                contributorId: alice.id,
                isPublished: false,
                name: "Older submission",
            })
            const middle = await createCafe({
                contributorId: alice.id,
                isPublished: false,
                name: "Middle submission",
            })
            const newer = await createCafe({
                contributorId: alice.id,
                isPublished: false,
                name: "Newer submission",
            })
            const db = await dbClient()
            await db.query(
                `UPDATE cafes SET created_at = $2 WHERE id = $1`,
                [older.id, new Date("2026-01-01T00:00:00Z")],
            )
            await db.query(
                `UPDATE cafes SET created_at = $2 WHERE id = $1`,
                [middle.id, new Date("2026-01-02T00:00:00Z")],
            )
            await db.query(
                `UPDATE cafes SET created_at = $2 WHERE id = $1`,
                [newer.id, new Date("2026-01-03T00:00:00Z")],
            )

            const { request } = makeApp()
            const pageOne = await request("GET", "/v1/me/submissions?limit=2", alice)
            expect(pageOne.status).toBe(200)
            const firstBody = (await pageOne.json()) as ListBody
            expect(firstBody.data.map((row) => String(row.id))).toEqual([
                newer.id,
                middle.id,
            ])
            expect(firstBody.page.has_more).toBe(true)
            expect(typeof firstBody.page.next_cursor).toBe("string")

            const pageTwo = await request(
                "GET",
                `/v1/me/submissions?limit=2&cursor=${firstBody.page.next_cursor}`,
                alice,
            )
            expect(pageTwo.status).toBe(200)
            const secondBody = (await pageTwo.json()) as ListBody
            expect(secondBody.data.map((row) => String(row.id))).toEqual([older.id])
            expect(secondBody.page.has_more).toBe(false)
            expect(secondBody.page.next_cursor).toBeNull()

            const oldest = await request(
                "GET",
                "/v1/me/submissions?sort=oldest",
                alice,
            )
            expect(oldest.status).toBe(200)
            const oldestBody = (await oldest.json()) as ListBody
            expect(oldestBody.data.map((row) => String(row.id))).toEqual([
                older.id,
                middle.id,
                newer.id,
            ])

            const wrongSort = await request(
                "GET",
                `/v1/me/submissions?sort=oldest&cursor=${firstBody.page.next_cursor}`,
                alice,
            )
            expect(wrongSort.status).toBe(422)
            expect(((await wrongSort.json()) as ErrorEnvelope).error.code).toBe(
                "validation_failed",
            )
        },
        30_000,
    )
})
