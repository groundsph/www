import { t } from "elysia"
import { and, desc, eq, inArray } from "drizzle-orm"
import { cafeVisits, cafes, user, userFollows } from "@/db/schema"
import { getDatabase } from "../db"
import { ApiError } from "../contract/errors"
import type { Viewer } from "../identity"
import { apiPath } from "../platform"
import { isActiveSupporterRow } from "../supporters"
import type { RouteRegistrar } from "./types"

const FEED_CHECK_IN_LIMIT = 50
const FEED_GROUP_LIMIT_DEFAULT = 10
const FEED_GROUP_LIMIT_MAX = 50

const nullableString = t.Union([t.String(), t.Null()])

const feedVisitorSchema = t.Object({
    id: t.String(),
    username: t.String(),
    display_name: t.String(),
    avatar_url: nullableString,
    is_supporter: t.Optional(t.Boolean()),
})

const groupedCafeFeedSchema = t.Object({
    cafe_id: t.String(),
    cafe_name: t.String(),
    cafe_slug: t.String(),
    cafe_thumbnail: nullableString,
    latest_visited_at: t.String(),
    visitors: t.Array(feedVisitorSchema),
    visitor_count: t.Number(),
})

const feedResponseSchema = t.Object({
    data: t.Array(groupedCafeFeedSchema),
})

function requireViewer(viewer: Viewer | null): Viewer {
    if (!viewer) throw new ApiError("unauthenticated")
    return viewer
}

/**
 * Mirrors the System's `publicCafeConditions()` (ADR 0002): a Test cafe is
 * hidden unless this is a development build, and unpublished or deactivated
 * cafes never reach a visitor. The API does not import the System's helpers
 * (ADR 0004), so the rule is duplicated here.
 */
function publicCafeConditions() {
    const conditions = []
    if (process.env.NODE_ENV !== "development") {
        conditions.push(eq(cafes.isTest, false))
    }
    conditions.push(eq(cafes.isPublished, true))
    conditions.push(eq(cafes.isActive, true))
    return conditions
}

export interface FeedVisitor {
    id: string
    username: string
    displayName: string
    avatarUrl: string | null
    isSupporter: boolean
}

export interface FeedCheckIn {
    id: string
    userId: string
    username: string
    displayName: string
    avatarUrl: string | null
    isSupporter: boolean
    cafeId: string
    cafeName: string
    cafeSlug: string
    cafeThumbnail: string | null
    visitedAt: string
}

export interface GroupedCafeFeed {
    cafeId: string
    cafeName: string
    cafeSlug: string
    cafeThumbnail: string | null
    latestVisitedAt: string
    visitors: FeedVisitor[]
    visitorCount: number
}

/**
 * Groups check-ins by cafe exactly as the System's `groupCheckInsByCafe` does:
 * one group per cafe, unique visitors in first-seen (newest-check-in) order,
 * `latestVisitedAt` is the newest check-in in the group, and groups sort by
 * `latestVisitedAt` descending.
 */
export function groupCheckInsByCafe(
    checkIns: readonly FeedCheckIn[],
): GroupedCafeFeed[] {
    const cafeMap = new Map<string, GroupedCafeFeed>()

    for (const checkIn of checkIns) {
        const existing = cafeMap.get(checkIn.cafeId)
        if (!existing) {
            cafeMap.set(checkIn.cafeId, {
                cafeId: checkIn.cafeId,
                cafeName: checkIn.cafeName,
                cafeSlug: checkIn.cafeSlug,
                cafeThumbnail: checkIn.cafeThumbnail,
                latestVisitedAt: checkIn.visitedAt,
                visitors: [
                    {
                        id: checkIn.userId,
                        username: checkIn.username,
                        displayName: checkIn.displayName,
                        avatarUrl: checkIn.avatarUrl,
                        isSupporter: checkIn.isSupporter,
                    },
                ],
                visitorCount: 1,
            })
            continue
        }

        if (
            new Date(checkIn.visitedAt) > new Date(existing.latestVisitedAt)
        ) {
            existing.latestVisitedAt = checkIn.visitedAt
        }

        const visitorExists = existing.visitors.some(
            (visitor) => visitor.id === checkIn.userId,
        )
        if (!visitorExists) {
            existing.visitors.push({
                id: checkIn.userId,
                username: checkIn.username,
                displayName: checkIn.displayName,
                avatarUrl: checkIn.avatarUrl,
                isSupporter: checkIn.isSupporter,
            })
            existing.visitorCount = existing.visitors.length
        }
    }

    return Array.from(cafeMap.values()).sort(
        (a, b) =>
            new Date(b.latestVisitedAt).getTime() -
            new Date(a.latestVisitedAt).getTime(),
    )
}

function serializeGroup(group: GroupedCafeFeed) {
    return {
        cafe_id: group.cafeId,
        cafe_name: group.cafeName,
        cafe_slug: group.cafeSlug,
        cafe_thumbnail: group.cafeThumbnail,
        latest_visited_at: group.latestVisitedAt,
        visitors: group.visitors.map((visitor) => ({
            id: visitor.id,
            username: visitor.username,
            display_name: visitor.displayName,
            avatar_url: visitor.avatarUrl,
            is_supporter: visitor.isSupporter,
        })),
        visitor_count: group.visitorCount,
    }
}

export async function followedUsersFeed(userId: string, limit: number) {
    const db = getDatabase()
    const now = new Date()
    const followingRows = await db
        .select({ followingId: userFollows.followingId })
        .from(userFollows)
        .where(eq(userFollows.followerId, userId))
    const followingIds = followingRows.map((row) => row.followingId)
    if (followingIds.length === 0) return []

    const checkInRows = await db
        .select({
            id: cafeVisits.id,
            userId: cafeVisits.userId,
            username: user.username,
            displayName: user.name,
            avatarUrl: user.image,
            isSupporter: user.isSupporter,
            supporterExpiresAt: user.supporterExpiresAt,
            cafeId: cafeVisits.cafeId,
            cafeName: cafes.name,
            cafeSlug: cafes.slug,
            cafeThumbnail: cafes.thumbnail,
            visitedAt: cafeVisits.visitedAt,
        })
        .from(cafeVisits)
        .innerJoin(user, eq(cafeVisits.userId, user.id))
        .innerJoin(cafes, eq(cafeVisits.cafeId, cafes.id))
        .where(
            and(
                inArray(cafeVisits.userId, followingIds),
                ...publicCafeConditions(),
            ),
        )
        .orderBy(desc(cafeVisits.visitedAt))
        .limit(FEED_CHECK_IN_LIMIT)

    const checkIns: FeedCheckIn[] = checkInRows.map((row) => ({
        id: row.id,
        userId: row.userId,
        username: row.username ?? "",
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        isSupporter: isActiveSupporterRow(row, now),
        cafeId: row.cafeId,
        cafeName: row.cafeName,
        cafeSlug: row.cafeSlug,
        cafeThumbnail: row.cafeThumbnail,
        visitedAt: (row.visitedAt ?? new Date()).toISOString(),
    }))

    return groupCheckInsByCafe(checkIns).slice(0, limit)
}

export function registerFeedRoutes(app: RouteRegistrar) {
    app.get(
        apiPath("/me/feed"),
        async ({
            viewer,
            query,
        }: {
            viewer: Viewer | null
            query: { limit?: number | string }
        }) => {
            const current = requireViewer(viewer)
            const rawLimit = query?.limit
            const limit =
                rawLimit === undefined || rawLimit === ""
                    ? FEED_GROUP_LIMIT_DEFAULT
                    : Number(rawLimit)
            if (
                !Number.isInteger(limit) ||
                limit < 1 ||
                limit > FEED_GROUP_LIMIT_MAX
            ) {
                throw new ApiError("validation_failed", {
                    details: {
                        issues: [
                            {
                                path: "limit",
                                message: `Limit must be an integer between 1 and ${FEED_GROUP_LIMIT_MAX}.`,
                            },
                        ],
                    },
                })
            }
            const groups = await followedUsersFeed(current.id, limit)
            return { data: groups.map(serializeGroup) }
        },
        {
            query: t.Object({
                limit: t.Optional(
                    t.Numeric({
                        minimum: 1,
                        maximum: FEED_GROUP_LIMIT_MAX,
                    }),
                ),
            }),
            response: { 200: feedResponseSchema },
            auth: "session",
            detail: {
                tags: ["me"],
                summary: "Check-ins from followed people, grouped by cafe",
            },
        },
    )
}
