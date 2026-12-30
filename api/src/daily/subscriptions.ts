import { and, db, eq, lt, sql } from "@/db"
import { badgeDefinitions, user, userBadges } from "@/db/schema"
import { expireUserWidgetSnapshots } from "../widgets/refresh"
import type { DailyContext, DailyJobResult } from "./types"

/** The badge definition awarded to supporters; removed when status expires. */
export const SUPPORTER_BADGE_NAME = "GroundsPH Supporter"

export interface ExpireSubscriptionsData {
    expired: number
    total: number
}

/**
 * Clear supporter status for every supporter whose expiry has passed.
 *
 * Lifetime supporters have `supporter_expires_at = NULL` and are never
 * selected. Each supporter is updated and their badge removed in one
 * transaction, so a failure cannot leave status and badge disagreeing.
 */
export async function expireSubscriptions(
    context: DailyContext,
): Promise<DailyJobResult<ExpireSubscriptionsData>> {
    const expiredSupporters = await db
        .select({ id: user.id })
        .from(user)
        .where(
            and(
                eq(user.isSupporter, true),
                // Lifetime supporters have NULL expiry and never expire.
                sql`${user.supporterExpiresAt} IS NOT NULL`,
                lt(user.supporterExpiresAt, context.now),
            ),
        )

    if (expiredSupporters.length === 0) {
        return {
            ok: true,
            summary: "0 expired supporter(s)",
            data: { expired: 0, total: 0 },
        }
    }

    const badgeRows = await db
        .select({ id: badgeDefinitions.id })
        .from(badgeDefinitions)
        .where(eq(badgeDefinitions.name, SUPPORTER_BADGE_NAME))
        .limit(1)
    const supporterBadgeId = badgeRows[0]?.id

    const errors: string[] = []
    let expiredCount = 0
    const expiredUserIds: string[] = []

    for (const supporter of expiredSupporters) {
        try {
            await db.transaction(async (tx) => {
                await tx
                    .update(user)
                    .set({ isSupporter: false })
                    .where(eq(user.id, supporter.id))

                if (supporterBadgeId) {
                    await tx
                        .delete(userBadges)
                        .where(
                            and(
                                eq(userBadges.userId, supporter.id),
                                eq(userBadges.badgeId, supporterBadgeId),
                            ),
                        )
                }
            })
            expiredCount += 1
            if (supporterBadgeId) expiredUserIds.push(supporter.id)
        } catch (error) {
            errors.push(
                `supporter ${supporter.id}: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            )
        }
    }

    if (expiredUserIds.length > 0) {
        try {
            await expireUserWidgetSnapshots({
                userIds: expiredUserIds,
                kinds: ["journey"],
            })
        } catch (error) {
            console.error("[api] widget snapshot expiry failed", error)
        }
    }

    return {
        ok: errors.length === 0,
        summary: `${expiredCount} of ${expiredSupporters.length} expired supporter(s) cleared`,
        errors: errors.length > 0 ? errors : undefined,
        data: { expired: expiredCount, total: expiredSupporters.length },
    }
}
