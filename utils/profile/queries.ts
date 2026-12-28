import { and, count, desc, eq, inArray, sql } from "drizzle-orm"
import { db } from "@/db"
import { badgeDefinitions, cafeVisits, cafes, contributionLogs, userBadges } from "@/db/schema"
import { publicCafeConditions } from "@/utils/filters"

/** Every cafe a person has visited, oldest first visit first. */
export async function readVisitedCafes(userId: string) {
    const rows = await db
        .select({
            cafeId: cafeVisits.cafeId,
            name: cafes.name,
            slug: cafes.slug,
            thumbnail: cafes.thumbnail,
            badgeStampUrl: cafes.badgeStampUrl,
            visitCount: count(),
            firstVisit: sql<string>`MIN(${cafeVisits.visitedAt})`,
            lastVisit: sql<string>`MAX(${cafeVisits.visitedAt})`,
        })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(and(eq(cafeVisits.userId, userId), ...publicCafeConditions()))
        .groupBy(cafeVisits.cafeId, cafes.id, cafes.name, cafes.slug, cafes.thumbnail, cafes.badgeStampUrl)

    return rows.sort(
        (a, b) => new Date(a.firstVisit).getTime() - new Date(b.firstVisit).getTime(),
    )
}

/** The hearted and wishlisted cafes of a passport, in the order the person added them. */
export async function readPassportCafes(passport: { favorite_ids?: string[]; wishlist_ids?: string[] } | null) {
    const favoriteIds = passport?.favorite_ids ?? []
    const wishlistIds = passport?.wishlist_ids ?? []
    const ids = [...new Set([...favoriteIds, ...wishlistIds])]
    const rows =
        ids.length > 0
            ? await db
                  .select({ id: cafes.id, name: cafes.name, slug: cafes.slug, thumbnail: cafes.thumbnail })
                  .from(cafes)
                  .where(and(inArray(cafes.id, ids), ...publicCafeConditions()))
            : []
    const byId = new Map(rows.map((cafe) => [cafe.id, cafe]))
    const pick = (wanted: string[]) =>
        wanted.flatMap((id) => {
            const cafe = byId.get(id)
            return cafe ? [cafe] : []
        })

    return { favorites: pick(favoriteIds), wishlist: pick(wishlistIds) }
}

/** A person's most recent contribution logs, newest first, with their cafes. */
export async function readRecentContributions(userId: string, limit: number = 50) {
    return db
        .select({
            id: contributionLogs.id,
            logUserId: contributionLogs.userId,
            cafeId: contributionLogs.cafeId,
            actionType: contributionLogs.actionType,
            details: contributionLogs.details,
            createdAt: contributionLogs.createdAt,
            cafeTableId: cafes.id,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
        })
        .from(contributionLogs)
        .leftJoin(cafes, eq(contributionLogs.cafeId, cafes.id))
        .where(eq(contributionLogs.userId, userId))
        .orderBy(desc(contributionLogs.createdAt))
        .limit(limit)
}

/** Every badge definition. */
export async function readBadgeDefinitions() {
    return db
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
        .orderBy(badgeDefinitions.rarity, badgeDefinitions.name)
}

/** A person's badge awards, each with its definition. */
export async function readUserBadgeAwards(userId: string) {
    return db
        .select({
            id: userBadges.id,
            userId: userBadges.userId,
            badgeId: userBadges.badgeId,
            awardedAt: userBadges.awardedAt,
            evidenceUrl: userBadges.evidenceUrl,
            badge: badgeDefinitions,
        })
        .from(userBadges)
        .leftJoin(badgeDefinitions, eq(userBadges.badgeId, badgeDefinitions.id))
        .where(eq(userBadges.userId, userId))
}
