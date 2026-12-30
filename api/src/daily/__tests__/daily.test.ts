import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(60_000)

async function testDatabaseUrl(): Promise<string | null> {
    const candidate = await reachableDatabaseUrl()
    if (!candidate) return null
    try {
        const database = new URL(candidate).pathname.replace(/^\//, "")
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    return candidate
}

const databaseUrl = await testDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL ??= databaseUrl

const { SUPPORTER_BADGE_NAME, expireSubscriptions } = await import(
    "../subscriptions"
)
const { expireVouchers } = await import("../vouchers")
const { evaluateHiddenGems } = await import("../hidden-gems")
const { previousSnapshotMonth, snapshotLeaderboards } = await import(
    "../leaderboards"
)
const { cleanupSystemLogs } = await import("../logs")
const { DAILY_ADVISORY_LOCK_KEY, runDailyJobs } = await import("../run")
const { closePgPools } = await import("../../pg")

const NCR = "NCR - National Capital Region"

let client: Client
const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdBadgeIds: string[] = []
const createdSnapshotMonths = new Set<string>()
let previousRetentionSetting: string | null | undefined = undefined

async function query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
): Promise<T[]> {
    const result = await client.query<T>(text, params)
    return result.rows
}

async function createUser(overrides: Record<string, unknown> = {}): Promise<string> {
    const id = randomUUID()
    const username = `daily_${id.slice(0, 8)}`
    await query(
        `INSERT INTO "user" (id, name, email, email_verified, role, username, is_private, deleted_at)
         VALUES ($1, $2, $3, true, 'user', $4, false, NULL)`,
        [id, `Daily ${username}`, `${username}@example.test`, username],
    )
    createdUserIds.push(id)
    if (Object.keys(overrides).length > 0) {
        const keys = Object.keys(overrides)
        const sets = keys
            .map((key, index) => `${key} = $${index + 2}`)
            .join(", ")
        await query(`UPDATE "user" SET ${sets} WHERE id = $1`, [
            id,
            ...keys.map((key) => overrides[key]),
        ])
    }
    return id
}

async function createCafe(options: {
    region?: string
    isHiddenGem?: boolean
} = {}): Promise<string> {
    const id = randomUUID()
    const slug = `daily-cafe-${id.slice(0, 8)}`
    await query(
        `INSERT INTO cafes (
            id, name, slug, address_display, city_municipality, province,
            region, price_level, is_test, is_published, is_active, is_hidden_gem
         ) VALUES (
            $1, $2, $3, 'Test Street', 'Makati', 'Metro Manila',
            $4, 'mid'::price_level, false, true, true, $5
         )`,
        [id, `Daily Cafe ${id.slice(0, 6)}`, slug, options.region ?? NCR, options.isHiddenGem ?? false],
    )
    createdCafeIds.push(id)
    return id
}

async function createVisit(
    userId: string,
    cafeId: string,
    visitedAt: Date,
): Promise<void> {
    await query(
        `INSERT INTO cafe_visits (user_id, cafe_id, visited_at) VALUES ($1, $2, $3)`,
        [userId, cafeId, visitedAt],
    )
}

beforeAll(async () => {
    if (!databaseUrl) return
    client = new Client({ connectionString: databaseUrl })
    await client.connect()
})

afterAll(async () => {
    if (client) {
        if (createdSnapshotMonths.size > 0) {
            await query(
                `DELETE FROM monthly_leaderboard_snapshots WHERE year_month = ANY($1::text[])`,
                [[...createdSnapshotMonths]],
            ).catch(() => {})
        }
        await query(
            `DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])`,
            [createdUserIds],
        ).catch(() => {})
        await query(
            `DELETE FROM discount_campaigns WHERE cafe_id = ANY($1::uuid[])`,
            [createdCafeIds],
        ).catch(() => {})
        await query(
            `DELETE FROM cafe_visits WHERE user_id = ANY($1::uuid[])`,
            [createdUserIds],
        ).catch(() => {})
        await query(
            `DELETE FROM cafes WHERE id = ANY($1::uuid[])`,
            [createdCafeIds],
        ).catch(() => {})
        await query(
            `DELETE FROM entitlements WHERE user_id = ANY($1::uuid[])`,
            [createdUserIds],
        ).catch(() => {})
        await query(
            `DELETE FROM supporter_subscriptions WHERE user_id = ANY($1::uuid[])`,
            [createdUserIds],
        ).catch(() => {})
        await query(
            `DELETE FROM user_badges WHERE user_id = ANY($1::uuid[])`,
            [createdUserIds],
        ).catch(() => {})
        await query(`DELETE FROM "user" WHERE id = ANY($1::uuid[])`, [
            createdUserIds,
        ]).catch(() => {})
        if (createdBadgeIds.length > 0) {
            await query(
                `DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])`,
                [createdBadgeIds],
            ).catch(() => {})
        }
        if (previousRetentionSetting !== undefined) {
            if (previousRetentionSetting === null) {
                await query(
                    `DELETE FROM site_settings WHERE key = 'log_retention_days'`,
                ).catch(() => {})
            } else {
                await query(
                    `UPDATE site_settings SET value = $1 WHERE key = 'log_retention_days'`,
                    [previousRetentionSetting],
                ).catch(() => {})
            }
        }
        await client.end().catch(() => {})
    }
    await closePgPools()
})

describe("the daily run calendar", () => {
    test("the snapshot month is the previous Manila month, not the UTC month", () => {
        // 2035-08-01 00:30 UTC is still 2035-07-31 20:30 in Manila.
        expect(previousSnapshotMonth(new Date("2035-08-01T00:30:00.000Z"))).toBe(
            "2035-07",
        )
        // 2035-07-31 16:30 UTC is 2035-08-01 00:30 in Manila.
        expect(previousSnapshotMonth(new Date("2035-07-31T16:30:00.000Z"))).toBe(
            "2035-07",
        )
        // 2035-09-01 00:00 UTC is 2035-09-01 08:00 in Manila -> previous is August.
        expect(previousSnapshotMonth(new Date("2035-09-01T00:00:00.000Z"))).toBe(
            "2035-08",
        )
    })
})

describe.skipIf(databaseUrl === null)("the unified daily jobs", () => {
    test("expire-subscriptions clears expired supporters and keeps lifetime/future ones", async () => {
        const now = new Date("2035-08-15T04:00:00.000Z")
        const past = new Date(now.getTime() - 86_400_000)
        const future = new Date(now.getTime() + 86_400_000)

        const expiredId = await createUser({
            is_supporter: true,
            supporter_expires_at: past,
        })
        const lifetimeId = await createUser({
            is_supporter: true,
            supporter_expires_at: null,
        })
        const futureId = await createUser({
            is_supporter: true,
            supporter_expires_at: future,
        })

        let badgeId =
            (
                await query<{ id: string }>(
                    `SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1`,
                    [SUPPORTER_BADGE_NAME],
                )
            )[0]?.id ?? null
        if (!badgeId) {
            badgeId = randomUUID()
            createdBadgeIds.push(badgeId)
            await query(
                `INSERT INTO badge_definitions (id, name, description, image_url, category, rarity)
                 VALUES ($1, $2, 'Supporter badge', 'https://cdn.grounds.ph/badge.png',
                         'achievement'::badge_category, 'rare'::badge_rarity)`,
                [badgeId, SUPPORTER_BADGE_NAME],
            )
        }

        const ids = [expiredId, lifetimeId, futureId]
        for (const userId of ids) {
            await query(
                `INSERT INTO user_badges (user_id, badge_id) VALUES ($1, $2)`,
                [userId, badgeId],
            )
        }

        const result = await expireSubscriptions({ now })
        expect(result.ok).toBe(true)
        expect(result.data?.expired).toBeGreaterThanOrEqual(1)

        const users = await query<{ id: string; is_supporter: boolean }>(
            `SELECT id, is_supporter FROM "user" WHERE id = ANY($1::uuid[])`,
            [ids],
        )
        const supporterById = new Map(users.map((row) => [row.id, row.is_supporter]))
        expect(supporterById.get(expiredId)).toBe(false)
        expect(supporterById.get(lifetimeId)).toBe(true)
        expect(supporterById.get(futureId)).toBe(true)

        const badges = await query<{ user_id: string }>(
            `SELECT user_id FROM user_badges WHERE user_id = ANY($1::uuid[]) AND badge_id = $2`,
            [ids, badgeId],
        )
        expect(badges.map((row) => row.user_id).sort()).toEqual(
            [futureId, lifetimeId].sort(),
        )
    })

    test("expire-subscriptions leaves active App Store Supporters alone and clears ended ones", async () => {
        const now = new Date("2035-08-15T04:00:00.000Z")
        const past = new Date(now.getTime() - 86_400_000)
        const future = new Date(now.getTime() + 86_400_000)

        let badgeId =
            (
                await query<{ id: string }>(
                    `SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1`,
                    [SUPPORTER_BADGE_NAME],
                )
            )[0]?.id ?? null
        if (!badgeId) {
            badgeId = randomUUID()
            createdBadgeIds.push(badgeId)
            await query(
                `INSERT INTO badge_definitions (id, name, description, image_url, category, rarity)
                 VALUES ($1, $2, 'Supporter badge', 'https://cdn.grounds.ph/badge.png',
                         'achievement'::badge_category, 'rare'::badge_rarity)`,
                [badgeId, SUPPORTER_BADGE_NAME],
            )
        }

        const activeId = await createUser({
            is_supporter: true,
            supporter_expires_at: future,
        })
        const endedId = await createUser({
            is_supporter: true,
            supporter_expires_at: past,
        })
        for (const [userId, expiresAt] of [
            [activeId, future],
            [endedId, past],
        ] as const) {
            const originalTransactionId = `otx-${randomUUID()}`
            await query(
                `INSERT INTO supporter_subscriptions
                    (user_id, provider, external_transaction_id, email, from_name,
                     amount, currency, is_subscription, period_end_at,
                     supporter_expires_at, is_lifetime, environment, signed_at,
                     created_at)
                 VALUES ($1, 'app_store', $2, $3, 'App Store', 149, 'PHP', true,
                         $4, $4, false, 'Production', $4, $4)`,
                [userId, originalTransactionId, `person-${userId}@example.test`, expiresAt],
            )
            await query(
                `INSERT INTO entitlements
                    (user_id, product_id, source, original_transaction_id,
                     expires_at, created_at, updated_at)
                 VALUES ($1, 'com.groundsph.app.supporter.monthly', 'iap', $2,
                         $3, $4, $4)`,
                [userId, originalTransactionId, expiresAt, past],
            )
            await query(
                `INSERT INTO user_badges (user_id, badge_id) VALUES ($1, $2)`,
                [userId, badgeId],
            )
        }

        const result = await expireSubscriptions({ now })
        expect(result.ok).toBe(true)
        expect(result.data?.expired).toBeGreaterThanOrEqual(1)

        const users = await query<{ id: string; is_supporter: boolean }>(
            `SELECT id, is_supporter FROM "user" WHERE id = ANY($1::uuid[])`,
            [[activeId, endedId]],
        )
        const supporterById = new Map(users.map((row) => [row.id, row.is_supporter]))
        expect(supporterById.get(activeId)).toBe(true)
        expect(supporterById.get(endedId)).toBe(false)

        const badges = await query<{ user_id: string }>(
            `SELECT user_id FROM user_badges WHERE user_id = ANY($1::uuid[]) AND badge_id = $2`,
            [[activeId, endedId], badgeId],
        )
        expect(badges.map((row) => row.user_id)).toEqual([activeId])

        const payments = await query<{ user_id: string; revoked_at: Date | null }>(
            `SELECT user_id, revoked_at FROM supporter_subscriptions
              WHERE user_id = ANY($1::uuid[]) ORDER BY user_id`,
            [[activeId, endedId]],
        )
        expect(payments).toHaveLength(2)
        expect(payments.every((row) => row.revoked_at === null)).toBe(true)
    })

    test("expire-vouchers expires only past-due active campaigns and claimable vouchers", async () => {
        const now = new Date("2035-08-15T04:00:00.000Z")
        const past = new Date(now.getTime() - 86_400_000)
        const future = new Date(now.getTime() + 86_400_000)

        const organizerId = await createUser()
        const cafeId = await createCafe()

        async function insertCampaign(
            name: string,
            endDate: Date,
        ): Promise<string> {
            const id = randomUUID()
            await query(
                `INSERT INTO discount_campaigns (
                    id, cafe_id, name, discount_type, discount_value,
                    max_redemptions, start_date, end_date, status, created_by
                 ) VALUES (
                    $1, $2, $3, 'percentage'::discount_type, 10,
                    10, $4, $5, 'active'::discount_campaign_status, $6
                 )`,
                [id, cafeId, name, past, endDate, organizerId],
            )
            return id
        }

        async function insertVoucher(
            campaignId: string,
            status: string,
            expiresAt: Date,
        ): Promise<string> {
            const id = randomUUID()
            await query(
                `INSERT INTO discount_vouchers (id, campaign_id, code, status, expires_at)
                 VALUES ($1, $2, $3, $4::voucher_status, $5)`,
                [id, campaignId, `DAILY${id.slice(0, 8)}`, status, expiresAt],
            )
            return id
        }

        const expiredCampaign = await insertCampaign("Daily Past Campaign", past)
        const activeCampaign = await insertCampaign("Daily Future Campaign", future)
        const voucherPastAvailable = await insertVoucher(
            expiredCampaign,
            "available",
            past,
        )
        const voucherPastClaimed = await insertVoucher(
            expiredCampaign,
            "claimed",
            past,
        )
        const voucherFutureAvailable = await insertVoucher(
            activeCampaign,
            "available",
            future,
        )
        const voucherRedeemed = await insertVoucher(
            expiredCampaign,
            "redeemed",
            past,
        )

        const result = await expireVouchers({ now })
        expect(result.ok).toBe(true)
        expect(result.data?.campaigns.expired).toBeGreaterThanOrEqual(1)

        const campaigns = await query<{ id: string; status: string }>(
            `SELECT id, status FROM discount_campaigns WHERE id = ANY($1::uuid[])`,
            [[expiredCampaign, activeCampaign]],
        )
        const statusByCampaign = new Map(
            campaigns.map((row) => [row.id, row.status]),
        )
        expect(statusByCampaign.get(expiredCampaign)).toBe("expired")
        expect(statusByCampaign.get(activeCampaign)).toBe("active")

        const vouchers = await query<{ id: string; status: string }>(
            `SELECT id, status FROM discount_vouchers WHERE id = ANY($1::uuid[])`,
            [
                [
                    voucherPastAvailable,
                    voucherPastClaimed,
                    voucherFutureAvailable,
                    voucherRedeemed,
                ],
            ],
        )
        const statusByVoucher = new Map(vouchers.map((row) => [row.id, row.status]))
        expect(statusByVoucher.get(voucherPastAvailable)).toBe("expired")
        expect(statusByVoucher.get(voucherPastClaimed)).toBe("expired")
        expect(statusByVoucher.get(voucherFutureAvailable)).toBe("available")
        expect(statusByVoucher.get(voucherRedeemed)).toBe("redeemed")
    })

    test("evaluate-hidden-gems uses the previous Manila month boundary and is idempotent", async () => {
        // Noon Manila on 2035-08-15 -> the period under evaluation is 2035-07
        // (2035-06-30T16:00:00Z .. 2035-07-31T16:00:00Z).
        const now = new Date("2035-08-15T04:00:00.000Z")

        const graduateId = await createCafe({ isHiddenGem: true })
        const stayId = await createCafe({ isHiddenGem: true })
        const boundaryId = await createCafe({ isHiddenGem: true })

        const visitorA = await createUser()
        const visitorB = await createUser()

        // One visit right on the Manila month start (16:00 UTC the day before)
        // and one mid-month: both count for July.
        await createVisit(visitorA, graduateId, new Date("2035-06-30T16:00:00.000Z"))
        await createVisit(visitorB, graduateId, new Date("2035-07-10T02:00:00.000Z"))

        // A visit one second before July in Manila belongs to June.
        await createVisit(visitorA, boundaryId, new Date("2035-06-30T15:59:59.000Z"))

        // A visit in August is outside the evaluated month entirely.
        await createVisit(visitorA, stayId, new Date("2035-08-03T02:00:00.000Z"))

        const result = await evaluateHiddenGems({ now, hiddenGemThreshold: 2 })
        expect(result.ok).toBe(true)
        expect(result.data?.period).toBe("2035-07")
        expect(result.data?.threshold).toBe(2)
        expect(result.data?.startDate).toBe("2035-06-30T16:00:00.000Z")
        expect(result.data?.endDate).toBe("2035-07-31T16:00:00.000Z")

        const report = result.data!.results.find(
            (entry) => entry.cafeId === graduateId,
        )
        expect(report?.uniqueVisitors).toBe(2)
        expect(report?.graduated).toBe(true)

        const cafes = await query<{
            id: string
            is_hidden_gem: boolean
            hidden_gem_last_evaluated_period: string | null
            hidden_gem_graduated_at: Date | null
        }>(
            `SELECT id, is_hidden_gem, hidden_gem_last_evaluated_period, hidden_gem_graduated_at
             FROM cafes WHERE id = ANY($1::uuid[])`,
            [[graduateId, stayId, boundaryId]],
        )
        const byId = new Map(cafes.map((row) => [row.id, row]))
        expect(byId.get(graduateId)?.is_hidden_gem).toBe(false)
        expect(byId.get(graduateId)?.hidden_gem_graduated_at).not.toBeNull()
        expect(byId.get(graduateId)?.hidden_gem_last_evaluated_period).toBe("2035-07")
        expect(byId.get(stayId)?.is_hidden_gem).toBe(true)
        expect(byId.get(stayId)?.hidden_gem_last_evaluated_period).toBe("2035-07")
        expect(byId.get(boundaryId)?.is_hidden_gem).toBe(true)
        expect(byId.get(boundaryId)?.hidden_gem_last_evaluated_period).toBe("2035-07")

        // A second run in the same month evaluates nothing: the period marker
        // is the idempotency guard.
        const rerun = await evaluateHiddenGems({ now, hiddenGemThreshold: 2 })
        expect(rerun.ok).toBe(true)
        expect(rerun.data?.cafesGraduated).toBe(0)
        expect(
            rerun.data?.results.some((entry) =>
                [graduateId, stayId, boundaryId].includes(entry.cafeId),
            ),
        ).toBe(false)
    })

    test("snapshot-leaderboards writes the previous Manila month once and skips existing slices", async () => {
        // Noon Manila 2035-08-15 -> snapshots 2035-07.
        const now = new Date("2035-08-15T04:00:00.000Z")
        const month = "2035-07"
        createdSnapshotMonths.add(month)

        const userId = await createUser()
        const cafeId = await createCafe()
        await createVisit(userId, cafeId, new Date("2035-07-12T02:00:00.000Z"))

        const result = await snapshotLeaderboards({ now })
        expect(result.ok).toBe(true)
        expect(result.data?.yearMonth).toBe(month)
        expect(result.data?.userCount).toBeGreaterThanOrEqual(2)

        const userRows = await query<{ region: string | null }>(
            `SELECT region FROM monthly_leaderboard_snapshots
             WHERE year_month = $1 AND type = 'user' AND user_id = $2`,
            [month, userId],
        )
        expect(userRows.map((row) => row.region).sort()).toEqual([NCR, null].sort())

        const cafeRows = await query<{ region: string | null }>(
            `SELECT region FROM monthly_leaderboard_snapshots
             WHERE year_month = $1 AND type = 'cafe' AND cafe_id = $2`,
            [month, cafeId],
        )
        expect(cafeRows.map((row) => row.region).sort()).toEqual([NCR, null].sort())

        const rerun = await snapshotLeaderboards({ now })
        expect(rerun.ok).toBe(true)
        expect(rerun.data?.userCount).toBe(0)
        expect(rerun.data?.cafeCount).toBe(0)

        const totals = await query<{ count: string }>(
            `SELECT count(*)::text AS count FROM monthly_leaderboard_snapshots
             WHERE year_month = $1 AND user_id = $2`,
            [month, userId],
        )
        expect(Number(totals[0]?.count)).toBe(2)
    })

    test("cleanup-system-logs deletes rows older than the retention setting", async () => {
        const now = new Date("2035-08-15T04:00:00.000Z")
        const userId = await createUser()

        const existing = await query<{ value: string }>(
            `SELECT value FROM site_settings WHERE key = 'log_retention_days' LIMIT 1`,
        )
        previousRetentionSetting = existing[0]?.value ?? null
        await query(
            `INSERT INTO site_settings (key, value, updated_at)
             VALUES ('log_retention_days', '180', $1)
             ON CONFLICT (key) DO UPDATE SET value = '180', updated_at = $1`,
            [now],
        )

        const entityId = randomUUID()
        async function insertLog(createdAt: Date): Promise<string> {
            const id = randomUUID()
            await query(
                `INSERT INTO system_logs (id, user_id, action, entity_type, entity_id, created_at)
                 VALUES ($1, $2, 'create', 'cafe', $3, $4)`,
                [id, userId, entityId, createdAt],
            )
            return id
        }

        const oldId = await insertLog(
            new Date(now.getTime() - 200 * 86_400_000),
        )
        const recentId = await insertLog(
            new Date(now.getTime() - 5 * 86_400_000),
        )

        const result = await cleanupSystemLogs({ now })
        expect(result.ok).toBe(true)
        expect(result.data?.retentionDays).toBe(180)
        expect(result.data?.deletedCount).toBeGreaterThanOrEqual(1)

        const remaining = await query<{ id: string }>(
            `SELECT id FROM system_logs WHERE id = ANY($1::uuid[])`,
            [[oldId, recentId]],
        )
        expect(remaining.map((row) => row.id)).toEqual([recentId])
    })

    test("a failing job does not stop the rest and marks the run failed", async () => {
        const run = await runDailyJobs({
            now: new Date("2035-08-15T04:00:00.000Z"),
            lock: false,
            jobs: [
                {
                    name: "first",
                    run: async () => ({ ok: true, summary: "first ok" }),
                },
                {
                    name: "explodes",
                    run: async () => {
                        throw new Error("boom")
                    },
                },
                {
                    name: "last",
                    run: async () => ({ ok: true, summary: "last ok" }),
                },
            ],
        })

        expect(run.skipped).toBe(false)
        expect(run.ok).toBe(false)
        expect(run.jobs.map((job) => job.name)).toEqual([
            "first",
            "explodes",
            "last",
        ])
        expect(run.jobs[0]?.ok).toBe(true)
        expect(run.jobs[1]?.ok).toBe(false)
        expect(run.jobs[1]?.errors).toEqual(["boom"])
        expect(run.jobs[2]?.ok).toBe(true)
    })

    test("a run skips when another invocation holds the advisory lock", async () => {
        const holder = new Client({ connectionString: databaseUrl! })
        await holder.connect()
        try {
            await holder.query("SELECT pg_advisory_lock($1::bigint)", [
                DAILY_ADVISORY_LOCK_KEY,
            ])

            const run = await runDailyJobs({
                now: new Date("2035-08-15T04:00:00.000Z"),
                jobs: [
                    {
                        name: "should-not-run",
                        run: async () => ({
                            ok: true,
                            summary: "must not be reached",
                        }),
                    },
                ],
            })

            expect(run.skipped).toBe(true)
            expect(run.ok).toBe(true)
            expect(run.jobs).toEqual([])
        } finally {
            await holder
                .query("SELECT pg_advisory_unlock($1::bigint)", [
                    DAILY_ADVISORY_LOCK_KEY,
                ])
                .catch(() => {})
            await holder.end().catch(() => {})
        }
    })
})
