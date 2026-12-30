import {
    and,
    asc,
    count,
    db,
    desc,
    eq,
    inArray,
    or,
    sql,
    type SQL,
    type SQLWrapper,
} from "@/db"
import {
    badgeDefinitions,
    cafeCrawls,
    cafeVisits,
    cafes,
    collections,
    contributionLogs,
    reviewInteractions,
    reviews,
    user,
    userBadges,
    userFollows,
} from "@/db/schema"
import { omitTestCafes, publicCafeConditions } from "@/utils/filters"
import { isActiveSupporterRow } from "../supporters"
import { selectFavoriteSpots } from "@/utils/profile/favorite-spots"
import {
    readBadgeDefinitions,
    readPassportCafes,
    readRecentContributions,
    readUserBadgeAwards,
    readVisitedCafes,
} from "@/utils/profile/queries"
import { readRank } from "@/utils/profile/rank"
import { isTimelineContribution } from "@/utils/profile/timeline"
import {
    buildPage,
    type DecodedCursor,
    type PageInfo,
    type ParsedListQuery,
    type SortDirection,
} from "../query"

function keysetOrderBy(
    sort: SQLWrapper,
    id: SQLWrapper,
    direction: SortDirection,
): SQL[] {
    return direction === "asc" ? [asc(sort), asc(id)] : [desc(sort), desc(id)]
}

function keysetAfter(
    sort: SQLWrapper,
    id: SQLWrapper,
    cursor: DecodedCursor,
    direction: SortDirection = cursor.direction,
): SQL {
    const operator = sql.raw(direction === "asc" ? ">" : "<")
    return sql`(${sort}, ${id}) ${operator} (${cursor.value}, ${cursor.id})`
}

function iso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString()
}

export interface Paged<T> {
    data: T[]
    page: PageInfo
}

interface BadgeDefinitionRow {
    id: string
    name: string
    description: string
    imageUrl: string
    category: string
    rarity: string
    metadata: unknown
    createdAt: Date | null
}

interface BadgeAssignmentRow {
    id: string
    userId: string
    badgeId: string
    awardedAt: Date | null
    evidenceUrl: string | null
    badge: BadgeDefinitionRow | null
}

const badgeAssignmentColumns = {
    id: userBadges.id,
    userId: userBadges.userId,
    badgeId: userBadges.badgeId,
    awardedAt: userBadges.awardedAt,
    evidenceUrl: userBadges.evidenceUrl,
    badge: badgeDefinitions,
}

function mapBadgeAssignment(row: BadgeAssignmentRow) {
    return {
        id: row.id,
        user_id: row.userId,
        badge_id: row.badgeId,
        awarded_at: iso(row.awardedAt),
        evidence_url: row.evidenceUrl,
        badge: row.badge
            ? {
                  id: row.badge.id,
                  name: row.badge.name,
                  description: row.badge.description,
                  image_url: row.badge.imageUrl,
                  category: row.badge.category,
                  rarity: row.badge.rarity,
                  metadata: row.badge.metadata,
                  created_at: iso(row.badge.createdAt),
              }
            : null,
    }
}

export async function readPublicProfile(userId: string) {
    const [profile] = await db
        .select({
            id: user.id,
            name: user.name,
            username: user.username,
            image: user.image,
            bio: user.bio,
            role: user.role,
            isSupporter: user.isSupporter,
            supportSince: user.supportSince,
            supporterExpiresAt: user.supporterExpiresAt,
            totalContribution: user.totalContribution,
            profileCompleted: user.profileCompleted,
            passport: user.passport,
            stats: user.stats,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            isPrivate: user.isPrivate,
            moderatorRegions: user.moderatorRegions,
        })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)

    if (!profile) return null
    const now = new Date()

    const badges = await db
        .select(badgeAssignmentColumns)
        .from(userBadges)
        .leftJoin(badgeDefinitions, eq(userBadges.badgeId, badgeDefinitions.id))
        .where(eq(userBadges.userId, userId))

    return {
        id: profile.id,
        username: profile.username,
        display_name: profile.name,
        avatar_url: profile.image,
        bio: profile.bio,
        role: profile.role,
        is_supporter: isActiveSupporterRow(profile, now),
        support_since: iso(profile.supportSince),
        supporter_expires_at: iso(profile.supporterExpiresAt),
        total_contribution: profile.totalContribution,
        profile_completed: profile.profileCompleted,
        passport: profile.passport,
        stats: profile.stats,
        created_at: iso(profile.createdAt),
        updated_at: iso(profile.updatedAt),
        is_private: profile.isPrivate ?? false,
        moderator_regions: profile.moderatorRegions ?? null,
        badges: badges.map((row) => mapBadgeAssignment(row as BadgeAssignmentRow)),
    }
}

export async function readUserReviews(
    userId: string,
    viewerId: string | null,
    parsed: ParsedListQuery,
): Promise<Paged<Record<string, unknown>>> {
    const sortColumn =
        parsed.sort === "rating"
            ? reviews.rating
            : parsed.sort === "oldest"
              ? reviews.createdAt
              : reviews.createdAt
    const conditions = [
        eq(reviews.userId, userId),
        eq(reviews.status, "published"),
        ...publicCafeConditions(),
        parsed.cursor ? keysetAfter(sortColumn, reviews.id, parsed.cursor, parsed.direction) : undefined,
    ]

    const rows = await db
        .select({
            id: reviews.id,
            rating: reviews.rating,
            comment: reviews.comment,
            createdAt: reviews.createdAt,
            userId: reviews.userId,
            images: reviews.images,
            likesCount: reviews.likesCount,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
        })
        .from(reviews)
        .innerJoin(cafes, eq(reviews.cafeId, cafes.id))
        .where(and(...conditions))
        .orderBy(...keysetOrderBy(sortColumn, reviews.id, parsed.direction))
        .limit(parsed.limit + 1)

    const likedIds = new Set<string>()
    if (viewerId && rows.length > 0) {
        const interactions = await db
            .select({ reviewId: reviewInteractions.reviewId })
            .from(reviewInteractions)
            .where(
                and(
                    eq(reviewInteractions.userId, viewerId),
                    eq(reviewInteractions.interactionType, "like"),
                    inArray(
                        reviewInteractions.reviewId,
                        rows.map((row) => row.id),
                    ),
                ),
            )
        for (const interaction of interactions) likedIds.add(interaction.reviewId)
    }

    const cursorFor = (row: (typeof rows)[number]): DecodedCursor => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value:
            parsed.sort === "rating"
                ? row.rating
                : (iso(row.createdAt) ?? ""),
        id: row.id,
    })
    const page = buildPage(rows, parsed.limit, cursorFor)
    return {
        data: page.data.map((row) => ({
            id: row.id,
            rating: row.rating,
            comment: row.comment,
            created_at: iso(row.createdAt),
            cafe: row.cafeName
                ? {
                      name: row.cafeName,
                      slug: row.cafeSlug,
                      thumbnail: row.cafeThumbnail ?? null,
                  }
                : null,
            images: row.images,
            likes_count: row.likesCount ?? 0,
            is_liked: likedIds.has(row.id),
            user_id: row.userId,
        })),
        page: page.page,
    }
}

export async function readUserCollections(
    userId: string,
    viewerId: string | null,
    parsed: ParsedListQuery,
): Promise<Paged<Record<string, unknown>>> {
    const isOwner = viewerId === userId
    const sortColumn =
        parsed.sort === "title" ? collections.title : collections.createdAt
    const rows = await db
        .select({
            id: collections.id,
            title: collections.title,
            slug: collections.slug,
            description: collections.description,
            coverImage: collections.coverImage,
            itemCount: collections.itemCount,
            isPublic: collections.isPublic,
            viewsCount: collections.viewsCount,
            likesCount: collections.likesCount,
            savesCount: collections.savesCount,
            createdAt: collections.createdAt,
        })
        .from(collections)
        .where(
            and(
                eq(collections.userId, userId),
                isOwner ? undefined : eq(collections.isPublic, true),
                parsed.cursor
                    ? keysetAfter(sortColumn, collections.id, parsed.cursor, parsed.direction)
                    : undefined,
            ),
        )
        .orderBy(...keysetOrderBy(sortColumn, collections.id, parsed.direction))
        .limit(parsed.limit + 1)

    const cursorFor = (row: (typeof rows)[number]): DecodedCursor => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: parsed.sort === "title" ? row.title : (iso(row.createdAt) ?? ""),
        id: row.id,
    })
    const page = buildPage(rows, parsed.limit, cursorFor)
    return {
        data: page.data.map((row) => ({
            ...row,
            createdAt: iso(row.createdAt),
        })),
        page: page.page,
    }
}

export async function readUserCrawls(
    userId: string,
    viewerId: string | null,
    parsed: ParsedListQuery,
): Promise<Paged<Record<string, unknown>>> {
    const isOwner = viewerId === userId
    const sortColumn =
        parsed.sort === "title" ? cafeCrawls.title : cafeCrawls.createdAt
    const rows = await db
        .select({
            id: cafeCrawls.id,
            title: cafeCrawls.title,
            slug: cafeCrawls.slug,
            description: cafeCrawls.description,
            coverImage: cafeCrawls.coverImage,
            status: cafeCrawls.status,
            isPublic: cafeCrawls.isPublic,
            itemCount: cafeCrawls.itemCount,
            viewsCount: cafeCrawls.viewsCount,
            savesCount: cafeCrawls.savesCount,
            likesCount: cafeCrawls.likesCount,
            createdAt: cafeCrawls.createdAt,
            userId: cafeCrawls.userId,
            authorId: user.id,
            authorUsername: user.username,
            authorDisplayName: user.name,
            authorAvatarUrl: user.image,
            authorIsSupporter: user.isSupporter,
            authorSupporterExpiresAt: user.supporterExpiresAt,
        })
        .from(cafeCrawls)
        .innerJoin(user, eq(cafeCrawls.userId, user.id))
        .where(
            and(
                eq(cafeCrawls.userId, userId),
                isOwner
                    ? undefined
                    : and(
                          eq(cafeCrawls.isPublic, true),
                          eq(cafeCrawls.status, "published"),
                      ),
                parsed.cursor
                    ? keysetAfter(sortColumn, cafeCrawls.id, parsed.cursor, parsed.direction)
                    : undefined,
            ),
        )
        .orderBy(...keysetOrderBy(sortColumn, cafeCrawls.id, parsed.direction))
        .limit(parsed.limit + 1)

    const cursorFor = (row: (typeof rows)[number]): DecodedCursor => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: parsed.sort === "title" ? row.title : (iso(row.createdAt) ?? ""),
        id: row.id,
    })
    const page = buildPage(rows, parsed.limit, cursorFor)
    const now = new Date()
    return {
        data: page.data.map((row) => ({
            id: row.id,
            title: row.title,
            slug: row.slug,
            description: row.description,
            coverImage: row.coverImage,
            status: row.status ?? "draft",
            is_public: row.isPublic ?? true,
            isPublic: row.isPublic ?? true,
            itemCount: row.itemCount ?? 0,
            viewsCount: row.viewsCount ?? 0,
            savesCount: row.savesCount ?? 0,
            likesCount: row.likesCount ?? 0,
            createdAt: iso(row.createdAt) ?? new Date().toISOString(),
            author: {
                id: row.authorId,
                username: row.authorUsername ?? "",
                displayName: row.authorDisplayName,
                avatarUrl: row.authorAvatarUrl,
                is_supporter: isActiveSupporterRow(row, now, "author"),
            },
        })),
        page: page.page,
    }
}

export async function readUserVisits(
    userId: string,
    parsed: ParsedListQuery,
): Promise<Paged<Record<string, unknown>>> {
    const lastVisitExpression = sql`max(${cafeVisits.visitedAt})`
    const visitCountExpression = sql`count(*)`
    const sortExpression =
        parsed.sort === "visits" ? visitCountExpression : lastVisitExpression

    const query = db
        .select({
            cafeId: cafeVisits.cafeId,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
            visitCount: count(),
            lastVisit: sql<string>`max(${cafeVisits.visitedAt})`,
        })
        .from(cafeVisits)
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(and(eq(cafeVisits.userId, userId), ...publicCafeConditions()))
        .groupBy(cafeVisits.cafeId, cafes.id, cafes.name, cafes.slug, cafes.thumbnail)
        .having(
            parsed.cursor
                ? keysetAfter(sortExpression, cafeVisits.cafeId, parsed.cursor, parsed.direction)
                : undefined,
        )
        .orderBy(...keysetOrderBy(sortExpression, cafeVisits.cafeId, parsed.direction))
        .limit(parsed.limit + 1)

    const rows = await query
    const cursorFor = (row: (typeof rows)[number]): DecodedCursor => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value:
            parsed.sort === "visits"
                ? Number(row.visitCount)
                : (iso(row.lastVisit) ?? ""),
        id: row.cafeId,
    })
    const page = buildPage(rows, parsed.limit, cursorFor)
    return {
        data: page.data.map((row) => ({
            cafeId: row.cafeId,
            cafeName: row.cafeName,
            cafeSlug: row.cafeSlug,
            cafeThumbnail: row.cafeThumbnail,
            visitCount: Number(row.visitCount),
            lastVisit: iso(row.lastVisit),
        })),
        page: page.page,
    }
}

export async function readUserBadges(
    userId: string,
    parsed: ParsedListQuery,
): Promise<Paged<Record<string, unknown>>> {
    const sortColumn = userBadges.awardedAt
    const rows = await db
        .select(badgeAssignmentColumns)
        .from(userBadges)
        .leftJoin(badgeDefinitions, eq(userBadges.badgeId, badgeDefinitions.id))
        .where(
            and(
                eq(userBadges.userId, userId),
                parsed.cursor
                    ? keysetAfter(sortColumn, userBadges.id, parsed.cursor, parsed.direction)
                    : undefined,
            ),
        )
        .orderBy(...keysetOrderBy(sortColumn, userBadges.id, parsed.direction))
        .limit(parsed.limit + 1)

    const cursorFor = (row: (typeof rows)[number]): DecodedCursor => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.awardedAt) ?? "",
        id: row.id,
    })
    const page = buildPage(rows, parsed.limit, cursorFor)
    return {
        data: page.data.map((row) =>
            mapBadgeAssignment(row as BadgeAssignmentRow) as unknown as Record<string, unknown>,
        ),
        page: page.page,
    }
}

export async function readUserContributions(
    userId: string,
    parsed: ParsedListQuery,
): Promise<Paged<Record<string, unknown>>> {
    const sortColumn =
        parsed.sort === "oldest"
            ? contributionLogs.createdAt
            : contributionLogs.createdAt
    const rows = await db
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
        .innerJoin(cafes, eq(contributionLogs.cafeId, cafes.id))
        .where(
            and(
                eq(contributionLogs.userId, userId),
                ...omitTestCafes([]),
                parsed.cursor
                    ? keysetAfter(sortColumn, contributionLogs.id, parsed.cursor, parsed.direction)
                    : undefined,
            ),
        )
        .orderBy(...keysetOrderBy(sortColumn, contributionLogs.id, parsed.direction))
        .limit(parsed.limit + 1)

    const cursorFor = (row: (typeof rows)[number]): DecodedCursor => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.createdAt) ?? "",
        id: row.id,
    })
    const page = buildPage(rows, parsed.limit, cursorFor)
    return {
        data: page.data.map((row) => ({
            id: row.id,
            user_id: row.logUserId,
            cafe_id: row.cafeId,
            action_type: row.actionType,
            details: row.details,
            created_at: iso(row.createdAt),
            cafe: {
                id: row.cafeTableId,
                name: row.cafeName,
                slug: row.cafeSlug,
                thumbnail: row.cafeThumbnail ?? "",
            },
        })),
        page: page.page,
    }
}

function followVisibilityCondition(viewerId: string | null): SQL | undefined {
    if (!viewerId) return eq(user.isPrivate, false)
    return or(
        eq(user.isPrivate, false),
        eq(user.id, viewerId),
        sql`exists (
            select 1 from user_follows viewer_follow
            where viewer_follow.follower_id = ${viewerId}::uuid
              and viewer_follow.following_id = ${user.id}
        )`,
    )
}

export async function readFollowList(
    kind: "followers" | "following",
    targetProfileId: string,
    viewerId: string | null,
    parsed: ParsedListQuery,
): Promise<Paged<Record<string, unknown>>> {
    const viewerIsProfileOwner = viewerId === targetProfileId
    const baseCondition =
        kind === "followers"
            ? eq(userFollows.followingId, targetProfileId)
            : eq(userFollows.followerId, targetProfileId)
    const listedUserJoin =
        kind === "followers"
            ? eq(userFollows.followerId, user.id)
            : eq(userFollows.followingId, user.id)
    const sortColumn = userFollows.createdAt

    const rows = await db
        .select({
            id: user.id,
            username: user.username,
            displayName: user.name,
            avatarUrl: user.image,
            isSupporter: user.isSupporter,
            supporterExpiresAt: user.supporterExpiresAt,
            followId: userFollows.id,
            followCreatedAt: userFollows.createdAt,
        })
        .from(userFollows)
        .innerJoin(user, listedUserJoin)
        .where(
            and(
                baseCondition,
                viewerIsProfileOwner ? undefined : followVisibilityCondition(viewerId),
                parsed.cursor
                    ? keysetAfter(sortColumn, userFollows.id, parsed.cursor, parsed.direction)
                    : undefined,
            ),
        )
        .orderBy(...keysetOrderBy(sortColumn, userFollows.id, parsed.direction))
        .limit(parsed.limit + 1)

    const cursorFor = (row: (typeof rows)[number]): DecodedCursor => ({
        sort: parsed.sort,
        direction: parsed.direction,
        value: iso(row.followCreatedAt) ?? "",
        id: row.followId,
    })
    const page = buildPage(rows, parsed.limit, cursorFor)
    const now = new Date()
    return {
        data: page.data.map((row) => ({
            id: row.id,
            username: row.username ?? "",
            displayName: row.displayName,
            avatarUrl: row.avatarUrl,
            is_supporter: isActiveSupporterRow(row, now),
        })),
        page: page.page,
    }
}

export async function readFollowCounts(userId: string): Promise<{
    followers: number
    following: number
}> {
    const [[followersResult], [followingResult]] = await Promise.all([
        db
            .select({ count: count() })
            .from(userFollows)
            .where(eq(userFollows.followingId, userId)),
        db
            .select({ count: count() })
            .from(userFollows)
            .where(eq(userFollows.followerId, userId)),
    ])
    return {
        followers: Number(followersResult?.count ?? 0),
        following: Number(followingResult?.count ?? 0),
    }
}

function toProfileCafe(cafe: { id: string; name: string; slug: string; thumbnail: string | null }) {
    return { cafe_id: cafe.id, name: cafe.name, slug: cafe.slug, thumbnail: cafe.thumbnail }
}

const rarityRank = { legendary: 0, rare: 1, common: 2 }

/** Every badge definition with this person's earned state, earned first, then by rarity and name. */
async function readBadgeCollection(userId: string) {
    const [definitions, awards] = await Promise.all([
        readBadgeDefinitions(),
        readUserBadgeAwards(userId),
    ])
    const awardedAt = new Map(awards.map((row) => [row.badgeId, row.awardedAt]))
    return definitions
        .map((badge) => ({
            id: badge.id,
            name: badge.name,
            description: badge.description,
            image_url: badge.imageUrl,
            category: badge.category,
            rarity: badge.rarity,
            metadata: badge.metadata,
            created_at: iso(badge.createdAt),
            earned: awardedAt.has(badge.id),
            awarded_at: iso(awardedAt.get(badge.id)),
        }))
        .sort(
            (a, b) =>
                Number(b.earned) - Number(a.earned) ||
                rarityRank[a.rarity] - rarityRank[b.rarity] ||
                (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
        )
}

/** What the website's profile pages read directly from the database. */
export async function readProfileData(userId: string) {
    const [profile] = await db
        .select({ stats: user.stats, passport: user.passport })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1)
    if (!profile) return null

    const stats = profile.stats as
        | (Parameters<typeof readRank>[0] & {
              total_reviews?: number
              total_photos?: number
              total_scouted?: number
          })
        | null
    const [visited, saved, contributions, badges] = await Promise.all([
        readVisitedCafes(userId),
        readPassportCafes(profile.passport as Parameters<typeof readPassportCafes>[0]),
        readRecentContributions(userId),
        readBadgeCollection(userId),
    ])
    const visits = visited.map((row) => ({
        cafe_id: row.cafeId,
        name: row.name,
        slug: row.slug,
        thumbnail: row.thumbnail,
        badge_stamp_url: row.badgeStampUrl,
        visit_count: row.visitCount,
        first_visit: iso(row.firstVisit),
        last_visit: iso(row.lastVisit),
    }))
    const rank = readRank(stats)

    return {
        rank: {
            scout_rank: rank.rank,
            activity_points: rank.points,
            next_rank: rank.nextRank,
            points_to_next_rank: rank.pointsNeeded,
            progress: rank.progress,
        },
        totals: {
            total_reviews: stats?.total_reviews ?? 0,
            total_photos: stats?.total_photos ?? 0,
            total_scouted: stats?.total_scouted ?? 0,
            contributions: contributions.filter((row) =>
                isTimelineContribution({ action_type: row.actionType }),
            ).length,
        },
        visits,
        favorite_spots: selectFavoriteSpots(visited).map((row) => ({
            ...toProfileCafe({ ...row, id: row.cafeId }),
            visit_count: row.visitCount,
        })),
        favorites: saved.favorites.map(toProfileCafe),
        wishlist: saved.wishlist.map(toProfileCafe),
        badges,
    }
}
