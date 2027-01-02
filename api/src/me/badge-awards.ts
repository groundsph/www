import { and, eq } from "drizzle-orm"
import { badgeDefinitions, userBadges } from "@/db/schema"
import { getDatabase } from "../db"
import type { BadgeName } from "../manage/badge-rules"
import { refreshUserWidgetSnapshots } from "../widgets/refresh"

export interface BadgeDefinitionSummary {
    id: string
    name: string
    description: string
    imageUrl: string
    category: string
    rarity: string
    metadata: unknown
    createdAt: Date | null
}

export type AwardBadgeByNameResult =
    | {
          ok: true
          awarded: boolean
          awardedAt: Date | null
          badge: BadgeDefinitionSummary
      }
    | { ok: false; reason: "badge_not_found" }

/**
 * Award one badge to a person by its definition name, duplicating the System's
 * award-by-name rule (ADR 0004).
 */
export async function awardBadgeByName(
    userId: string,
    name: BadgeName,
): Promise<AwardBadgeByNameResult> {
    const db = getDatabase()
    const [badge] = await db
        .select({
            id: badgeDefinitions.id,
            name: badgeDefinitions.name,
            description: badgeDefinitions.description,
            imageUrl: badgeDefinitions.imageUrl,
            category: badgeDefinitions.category,
            rarity: badgeDefinitions.rarity,
            metadata: badgeDefinitions.metadata,
            createdAt: badgeDefinitions.createdAt,
        })
        .from(badgeDefinitions)
        .where(eq(badgeDefinitions.name, name))
        .limit(1)
    if (!badge) return { ok: false, reason: "badge_not_found" }

    const inserted = await db
        .insert(userBadges)
        .values({ userId, badgeId: badge.id, awardedAt: new Date() })
        .onConflictDoNothing({
            target: [userBadges.userId, userBadges.badgeId],
        })
        .returning({ awardedAt: userBadges.awardedAt })

    const awarded = inserted.length > 0
    let awardedAt = inserted[0]?.awardedAt ?? null
    if (!awarded) {
        const [existing] = await db
            .select({ awardedAt: userBadges.awardedAt })
            .from(userBadges)
            .where(
                and(
                    eq(userBadges.userId, userId),
                    eq(userBadges.badgeId, badge.id),
                ),
            )
            .limit(1)
        awardedAt = existing?.awardedAt ?? null
    }

    if (awarded) {
        try {
            await refreshUserWidgetSnapshots({
                userId,
                kinds: ["journey"],
            })
        } catch (error) {
            console.error("[api] widget snapshot refresh failed", error)
        }
    }

    return { ok: true, awarded, awardedAt, badge }
}
