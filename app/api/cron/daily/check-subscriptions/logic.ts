import { db } from "@/db"
import { user, badgeDefinitions, userBadges } from "@/db/schema"
import { eq, lt, and, isNotNull } from "drizzle-orm"
import { refreshWidgetSnapshotsForUser } from "@/utils/widgets/refresh"

export interface CheckSubscriptionsResult {
    success: boolean
    supporters: {
        expired: number
        total: number
    }
    errors?: string[]
}

/**
 * Check for expired subscriptions (cafe and supporter)
 * Returns a result object with counts and any errors
 */
export async function checkSubscriptions(
    options: { now?: Date } = {}
): Promise<CheckSubscriptionsResult> {
    const now = options.now ?? new Date()
    const errors: string[] = []

    // ============================================
    // Check for expired supporters
    // ============================================

    let expiredSupportersCount = 0

    // Find supporters whose expiry has passed (null = lifetime, never expires)
    const expiredSupporters = await db
        .select({
            id: user.id,
            displayName: user.name,
            supporterExpiresAt: user.supporterExpiresAt,
        })
        .from(user)
        .where(
            and(
                eq(user.isSupporter, true),
                isNotNull(user.supporterExpiresAt),
                lt(user.supporterExpiresAt, now)
            )
        )

    if (expiredSupporters && expiredSupporters.length > 0) {
        console.log(`Found ${expiredSupporters.length} expired supporter(s)`)

        // Get the supporter badge ID
        const badgeResult = await db
            .select({ id: badgeDefinitions.id })
            .from(badgeDefinitions)
            .where(eq(badgeDefinitions.name, "GroundsPH Supporter"))
            .limit(1)

        const supporterBadgeId = badgeResult[0]?.id

        for (const supporter of expiredSupporters) {
            try {
                // Remove supporter status
                await db
                    .update(user)
                    .set({ isSupporter: false })
                    .where(eq(user.id, supporter.id))

                // Remove the supporter badge if exists
                if (supporterBadgeId) {
                    await db
                        .delete(userBadges)
                        .where(
                            and(
                                eq(userBadges.userId, supporter.id),
                                eq(userBadges.badgeId, supporterBadgeId)
                            )
                        )
                }

                await refreshWidgetSnapshotsForUser(supporter.id, { kinds: ["journey"] })

                console.log(`Expired supporter status for: ${supporter.displayName || supporter.id}`)
                expiredSupportersCount++
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : "Unknown error"
                errors.push(`Supporter ${supporter.id}: ${errorMessage}`)
                console.error(`Error expiring supporter ${supporter.id}:`, err)
            }
        }
    }

    return {
        success: true,
        supporters: {
            expired: expiredSupportersCount,
            total: expiredSupporters?.length ?? 0,
        },
        errors: errors.length > 0 ? errors : undefined,
    }
}
