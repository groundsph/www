import { and, db, eq, lt, sql } from "@/db"
import { discountCampaigns, discountVouchers } from "@/db/schema"
import type { DailyContext, DailyJobResult } from "./types"

export interface ExpireVouchersData {
    campaigns: { expired: number }
    vouchers: { expired: number }
}

/**
 * Expire discount campaigns and vouchers whose end date has passed.
 *
 * Campaigns expire only from `active`; vouchers expire from `available` or
 * `claimed`, never from an already redeemed or expired row. The two updates
 * are independent: a failure in one is recorded and the other still runs.
 */
export async function expireVouchers(
    context: DailyContext,
): Promise<DailyJobResult<ExpireVouchersData>> {
    const now = context.now
    const errors: string[] = []
    let expiredCampaigns = 0
    let expiredVouchers = 0

    try {
        const removed = await db
            .update(discountCampaigns)
            .set({ status: "expired", updatedAt: now })
            .where(
                and(
                    eq(discountCampaigns.status, "active"),
                    lt(discountCampaigns.endDate, now),
                ),
            )
            .returning({ id: discountCampaigns.id })
        expiredCampaigns = removed.length
    } catch (error) {
        errors.push(
            `campaigns: ${error instanceof Error ? error.message : String(error)}`,
        )
    }

    try {
        const removed = await db
            .update(discountVouchers)
            .set({ status: "expired", updatedAt: now })
            .where(
                and(
                    sql`${discountVouchers.status} IN ('available', 'claimed')`,
                    lt(discountVouchers.expiresAt, now),
                ),
            )
            .returning({ id: discountVouchers.id })
        expiredVouchers = removed.length
    } catch (error) {
        errors.push(
            `vouchers: ${error instanceof Error ? error.message : String(error)}`,
        )
    }

    return {
        ok: errors.length === 0,
        summary: `${expiredCampaigns} campaign(s) and ${expiredVouchers} voucher(s) expired`,
        errors: errors.length > 0 ? errors : undefined,
        data: {
            campaigns: { expired: expiredCampaigns },
            vouchers: { expired: expiredVouchers },
        },
    }
}
