import { toStoredThumbnail } from "./cafe-mapper"
import { isActiveSupporterRow } from "../supporters"
import { queryRows } from "./database"
import { omitTestCafes, publicCafeWhere } from "./filters"
import { computeUserLeaderboardLive } from "../manage/system/leaderboards"
import {
    currentMonthKey,
    formatYearMonthKey,
    getMonthWindow,
    resolveLeaderboardMonth,
    type YearMonth,
} from "../manila"

export interface CafeLeaderboardEntry {
    rank: number
    nationwideRank?: number | null
    cafeId: string
    name: string
    slug: string
    thumbnail: string
    region: string
    score: number
    visitCount: number
    reviewCount: number
    avgRating: number | null
}

function applyTieRanking<T extends { score: number }>(
    entries: T[],
): Array<T & { rank: number }> {
    if (entries.length === 0) return []
    const result: Array<T & { rank: number }> = []
    let currentRank = 1
    for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]!
        const prev = entries[i - 1]
        if (i > 0 && prev && entry.score !== prev.score) currentRank += 1
        result.push({ ...entry, rank: currentRank })
    }
    return result
}

interface LiveRow {
    cafe_id: string
    name: string
    slug: string
    thumbnail: string | null
    region: string
    visit_count: number | string | null
    unique_visitors: number | string | null
    review_count: number | string | null
    avg_rating: number | string | null
    likes_count: number | string | null
    page_views: number | string | null
}

async function computeCafeLeaderboardLive(
    selectedYearMonth: YearMonth,
    region: string | null,
    limit: number,
    historical = false,
): Promise<CafeLeaderboardEntry[]> {
    const window = getMonthWindow(formatYearMonthKey(selectedYearMonth))
    if (!window) return []

    const params: unknown[] = [window.startUtc, window.endUtc]
    let regionClause = ""
    if (region) {
        params.push(region)
        regionClause = ` AND cafes.region = $${params.length}`
    }
    const visibility = historical
        ? (omitTestCafes([], "cafes").join(" AND ") || "true")
        : publicCafeWhere("cafes")

    const rows = await queryRows<LiveRow>(
        `WITH monthly_visits AS (
            SELECT cafe_id,
                   count(id) AS visit_count,
                   count(distinct user_id) AS unique_visitors
            FROM cafe_visits
            WHERE visited_at >= $1 AND visited_at < $2
            GROUP BY cafe_id
         ),
         monthly_reviews AS (
            SELECT cafe_id,
                   count(distinct id) FILTER (WHERE status = 'published') AS review_count,
                   avg(rating) FILTER (WHERE status = 'published') AS avg_rating,
                   coalesce(sum(likes_count) FILTER (WHERE status = 'published'), 0) AS likes_count
            FROM reviews
            WHERE created_at >= $1 AND created_at < $2
            GROUP BY cafe_id
         ),
         monthly_page_views AS (
            SELECT cafe_id,
                   count(distinct visitor_id) AS page_views
            FROM cafe_page_views
            WHERE viewed_at >= $1 AND viewed_at < $2
            GROUP BY cafe_id
         )
         SELECT
            cafes.id AS cafe_id,
            cafes.name,
            cafes.slug,
            cafes.thumbnail,
            cafes.region,
            coalesce(monthly_visits.visit_count, 0) AS visit_count,
            coalesce(monthly_visits.unique_visitors, 0) AS unique_visitors,
            coalesce(monthly_reviews.review_count, 0) AS review_count,
            monthly_reviews.avg_rating,
            coalesce(monthly_reviews.likes_count, 0) AS likes_count,
            coalesce(monthly_page_views.page_views, 0) AS page_views
         FROM cafes
         LEFT JOIN monthly_visits ON monthly_visits.cafe_id = cafes.id
         LEFT JOIN monthly_reviews ON monthly_reviews.cafe_id = cafes.id
         LEFT JOIN monthly_page_views ON monthly_page_views.cafe_id = cafes.id
         WHERE ${visibility}${regionClause}
           AND (
                coalesce(monthly_visits.visit_count, 0)
                + coalesce(monthly_reviews.review_count, 0)
                + coalesce(monthly_page_views.page_views, 0)
           ) > 0`,
        params,
    )

    const scored = rows.map((r) => {
        const visitCount = Number(r.visit_count) || 0
        const uniqueVisitors = Number(r.unique_visitors) || 0
        const reviewCount = Number(r.review_count) || 0
        const avgRating = r.avg_rating != null ? Number(r.avg_rating) : null
        const likesCount = Number(r.likes_count) || 0
        const pageViews = Number(r.page_views) || 0
        const score =
            visitCount * 3 +
            uniqueVisitors * 2 +
            reviewCount * 5 +
            (avgRating ?? 0) * 10 +
            likesCount +
            pageViews * 0.5
        return {
            cafeId: r.cafe_id,
            name: r.name,
            slug: r.slug,
            thumbnail: r.thumbnail as string,
            region: r.region,
            score: Math.round(score),
            visitCount,
            reviewCount,
            avgRating,
        }
    })

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return a.name.localeCompare(b.name)
    })

    return applyTieRanking(scored.slice(0, limit)).map((r) => ({
        rank: r.rank,
        cafeId: r.cafeId,
        name: r.name,
        slug: r.slug,
        thumbnail: r.thumbnail,
        region: r.region,
        score: r.score,
        visitCount: r.visitCount,
        reviewCount: r.reviewCount,
        avgRating: r.avgRating,
    }))
}

interface SnapshotRow {
    rank: number
    cafe_id: string | null
    name: string
    slug: string
    thumbnail: string | null
    region: string
    score: number | string
    visit_count: number | null
    review_count: number | null
    avg_rating: number | string | null
}

async function computeCafeLeaderboardCore(
    region: string | null,
    limit: number,
    yearMonth: string,
    options: { computeLive?: boolean; now?: Date } = {},
): Promise<CafeLeaderboardEntry[]> {
    const now = options.now ?? new Date()
    const resolved = resolveLeaderboardMonth(yearMonth, now)
    const selectedMonth = formatYearMonthKey(resolved)
    const isCurrentMonth = selectedMonth === currentMonthKey(now)

    if (isCurrentMonth || options.computeLive) {
        return computeCafeLeaderboardLive(resolved, region, limit)
    }

    const params: unknown[] = [selectedMonth]
    let regionClause = ""
    if (region) {
        params.push(region)
        regionClause = ` AND monthly_leaderboard_snapshots.region = $${params.length}`
    } else {
        regionClause = " AND monthly_leaderboard_snapshots.region IS NULL"
    }
    params.push(limit)
    const limitPlaceholder = `$${params.length}`
    const visibility = omitTestCafes([], "cafes").join(" AND ") || "true"

    const snapshotResults = await queryRows<SnapshotRow>(
        `SELECT
            monthly_leaderboard_snapshots.rank,
            monthly_leaderboard_snapshots.cafe_id,
            cafes.name,
            cafes.slug,
            cafes.thumbnail,
            cafes.region,
            monthly_leaderboard_snapshots.score,
            monthly_leaderboard_snapshots.visit_count,
            monthly_leaderboard_snapshots.review_count,
            monthly_leaderboard_snapshots.avg_rating
         FROM monthly_leaderboard_snapshots
         INNER JOIN cafes ON cafes.id = monthly_leaderboard_snapshots.cafe_id
         WHERE monthly_leaderboard_snapshots.year_month = $1
           AND monthly_leaderboard_snapshots.type = 'cafe'
           ${regionClause}
           AND ${visibility}
         ORDER BY monthly_leaderboard_snapshots.rank
         LIMIT ${limitPlaceholder}`,
        params,
    )

    if (snapshotResults.length === 0) {
        return computeCafeLeaderboardLive(resolved, region, limit, true)
    }

    const seenCafeIds = new Set<string>()
    const leaderboard: CafeLeaderboardEntry[] = []
    for (const r of snapshotResults) {
        if (!r.cafe_id || seenCafeIds.has(r.cafe_id)) continue
        seenCafeIds.add(r.cafe_id)
        leaderboard.push({
            rank: r.rank,
            cafeId: r.cafe_id,
            name: r.name,
            slug: r.slug,
            thumbnail: toStoredThumbnail(r.thumbnail),
            region: r.region,
            score: Math.round(Number(r.score)),
            visitCount: r.visit_count || 0,
            reviewCount: r.review_count || 0,
            avgRating: r.avg_rating != null ? Number(r.avg_rating) : null,
        })
    }
    return leaderboard
}

/**
 * Monthly cafe leaderboard, live for the current Manila month and read from
 * the stored snapshot for a past one. Reads never write snapshots.
 */
export async function getCafeMonthlyLeaderboard(
    region?: string | null,
    limit: number = 20,
    yearMonth?: string | null,
    options: { computeLive?: boolean; now?: Date } = {},
): Promise<{
    leaderboard: CafeLeaderboardEntry[]
    selectedMonth: string
    region: string | null
}> {
    const now = options.now ?? new Date()
    const resolved = resolveLeaderboardMonth(yearMonth, now)
    const selectedMonth = formatYearMonthKey(resolved)
    const regionFilter = region || null
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit || 20)))

    const leaderboard = await computeCafeLeaderboardCore(
        regionFilter,
        safeLimit,
        selectedMonth,
        { computeLive: options.computeLive, now },
    )

    const nationwideRankMap = new Map<string, number>()
    if (regionFilter) {
        const nationwide = await computeCafeLeaderboardCore(null, 100, selectedMonth, {
            computeLive: options.computeLive,
            now,
        })
        for (const entry of nationwide) nationwideRankMap.set(entry.cafeId, entry.rank)
    }

    return {
        leaderboard: leaderboard.map((entry) => ({
            ...entry,
            nationwideRank: regionFilter ? (nationwideRankMap.get(entry.cafeId) ?? null) : null,
        })),
        selectedMonth,
        region: regionFilter,
    }
}

export interface UserLeaderboardEntry {
    userId: string
    username: string
    displayName: string
    avatarUrl: string | null
    isSupporter: boolean
    rank: number
    score: number
    visitCount: number
    cafesVisited: number
}

interface UserSnapshotRow {
    rank: number
    user_id: string | null
    username: string | null
    display_name: string
    avatar_url: string | null
    is_supporter: boolean | null
    supporter_expires_at: Date | null
    score: number | string
    visit_count: number | null
    cafes_visited: number | null
}

function toPublicUserEntry(entry: UserLeaderboardEntry): UserLeaderboardEntry {
    return {
        userId: entry.userId,
        username: entry.username,
        displayName: entry.displayName,
        avatarUrl: entry.avatarUrl,
        isSupporter: entry.isSupporter,
        rank: entry.rank,
        score: Math.round(Number(entry.score)),
        visitCount: entry.visitCount,
        cafesVisited: entry.cafesVisited,
    }
}

async function computeUserLeaderboardCore(
    region: string | null,
    limit: number,
    yearMonth: string,
    options: { computeLive?: boolean; now?: Date } = {},
): Promise<UserLeaderboardEntry[]> {
    const now = options.now ?? new Date()
    const resolved = resolveLeaderboardMonth(yearMonth, now)
    const selectedMonth = formatYearMonthKey(resolved)
    const isCurrentMonth = selectedMonth === currentMonthKey(now)

    if (isCurrentMonth || options.computeLive) {
        return (
            await computeUserLeaderboardLive(selectedMonth, region, limit)
        ).map(toPublicUserEntry)
    }

    const params: unknown[] = [selectedMonth]
    let regionClause = ""
    if (region) {
        params.push(region)
        regionClause = ` AND monthly_leaderboard_snapshots.region = $${params.length}`
    } else {
        regionClause = " AND monthly_leaderboard_snapshots.region IS NULL"
    }
    params.push(limit)
    const limitPlaceholder = `$${params.length}`

    const snapshotResults = await queryRows<UserSnapshotRow>(
        `SELECT
            monthly_leaderboard_snapshots.rank,
            monthly_leaderboard_snapshots.user_id,
            "user".username,
            "user".name AS display_name,
            "user".image AS avatar_url,
            "user".is_supporter AS is_supporter,
            "user".supporter_expires_at AS supporter_expires_at,
            monthly_leaderboard_snapshots.score,
            monthly_leaderboard_snapshots.visit_count,
            monthly_leaderboard_snapshots.cafes_visited
         FROM monthly_leaderboard_snapshots
         INNER JOIN "user" ON "user".id = monthly_leaderboard_snapshots.user_id
         WHERE monthly_leaderboard_snapshots.year_month = $1
           AND monthly_leaderboard_snapshots.type = 'user'
           AND coalesce("user".is_private, false) = false
           ${regionClause}
         ORDER BY monthly_leaderboard_snapshots.rank
         LIMIT ${limitPlaceholder}`,
        params,
    )

    if (snapshotResults.length === 0) {
        return (
            await computeUserLeaderboardLive(selectedMonth, region, limit)
        ).map(toPublicUserEntry)
    }

    const seenUserIds = new Set<string>()
    const leaderboard: UserLeaderboardEntry[] = []
    for (const row of snapshotResults) {
        if (!row.user_id || seenUserIds.has(row.user_id)) continue
        seenUserIds.add(row.user_id)
        leaderboard.push({
            userId: row.user_id,
            username: row.username ?? "",
            displayName: row.display_name,
            avatarUrl: row.avatar_url,
            isSupporter: isActiveSupporterRow(row, now),
            rank: row.rank,
            score: Math.round(Number(row.score)),
            visitCount: row.visit_count ?? 0,
            cafesVisited: row.cafes_visited ?? 0,
        })
    }
    return leaderboard
}

/**
 * Monthly user leaderboard, live for the current Manila month and read from
 * the stored snapshot for a past one with a live historical fallback. Reads
 * never write snapshots, and entries expose only the approved public fields.
 */
export async function getUserMonthlyLeaderboard(
    region?: string | null,
    limit: number = 20,
    yearMonth?: string | null,
    options: { computeLive?: boolean; now?: Date } = {},
): Promise<{
    leaderboard: UserLeaderboardEntry[]
    selectedMonth: string
    region: string | null
}> {
    const now = options.now ?? new Date()
    const resolved = resolveLeaderboardMonth(yearMonth, now)
    const selectedMonth = formatYearMonthKey(resolved)
    const regionFilter = region || null
    const normalizedLimit = Number.isFinite(limit) ? Math.trunc(limit) : 20
    const safeLimit = Math.max(1, Math.min(100, normalizedLimit))

    const leaderboard = await computeUserLeaderboardCore(
        regionFilter,
        safeLimit,
        selectedMonth,
        { computeLive: options.computeLive, now },
    )

    return {
        leaderboard,
        selectedMonth,
        region: regionFilter,
    }
}
