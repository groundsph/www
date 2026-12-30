import type { Client } from "pg"
import { shouldShowTestCafes } from "../explore/filters"
import {
    currentDayKey,
    currentMonthKey,
    formatYearMonthKey,
    getManilaDayOfYear,
    getManilaParts,
    getMonthWindow,
    parseYearMonth,
} from "../manila"
import { isActiveSupporterRow } from "../supporters"
import { isCafeOpenNow } from "../tools/time"
import {
    WIDGET_ACTIVITY_LIMIT,
    WIDGET_BADGE_LIST_LIMIT,
    WIDGET_BLOG_LIMIT,
    WIDGET_LEADERBOARD_LIMIT,
    WIDGET_NEARBY_LIMIT,
    WIDGET_RECENT_VISITS_LIMIT,
    WIDGET_REVIEW_EXCERPT_MAX_LENGTH,
} from "./limits"
import { sizedAvatarUrl, sizedCoverUrl, sizedThumbnailUrl } from "./images"

export function cleanText(value: unknown, maxLength: number): string {
    if (value === null || value === undefined) return ""
    return String(value).replace(/\s+/g, " ").trim().slice(0, maxLength)
}

export function nullableCleanText(
    value: unknown,
    maxLength: number,
): string | null {
    if (value === null || value === undefined) return null
    const cleaned = cleanText(value, maxLength)
    return cleaned.length === 0 ? null : cleaned
}

function round1(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return null
    return Math.round(numeric * 10) / 10
}

function iso(value: unknown): string | null {
    if (value === null || value === undefined) return null
    if (value instanceof Date) return value.toISOString()
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function roundCoordinate(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return null
    return Math.round(numeric * 100000) / 100000
}

/** API copy of the public cafe visibility gate (ADR 0002). */
export function publicCafeSql(alias = "cafes"): string {
    const clauses: string[] = []
    if (!shouldShowTestCafes()) clauses.push(`${alias}.is_test = false`)
    clauses.push(`${alias}.is_published = true`)
    clauses.push(`${alias}.is_active = true`)
    return clauses.join(" AND ")
}

export interface DailyCafe {
    slug: string
    name: string
    city: string
    rating: number | null
    price_level: string
    open_now: boolean
}

export interface DailyItem {
    date: string
    cafe: DailyCafe | null
    why: string
}

interface DailyCandidateRow {
    slug: string
    name: string
    city: string
    price_level: string
    operating_hours: unknown
    average_rating: number | string | null
}

function mapDailyCafe(row: DailyCandidateRow, at: Date): DailyCafe {
    return {
        slug: cleanText(row.slug, 80),
        name: cleanText(row.name, 60),
        city: cleanText(row.city, 40),
        rating: round1(row.average_rating),
        price_level: cleanText(row.price_level, 16),
        open_now: isCafeOpenNow(row.operating_hours, at),
    }
}

/** Sized cafe image addresses keyed by cafe slug for the given public slugs. */
export async function loadSizedCafeImages(
    client: Client,
    slugs: readonly string[],
): Promise<Record<string, string>> {
    const uniqueSlugs = [...new Set(slugs.filter((slug) => slug.length > 0))]
    if (uniqueSlugs.length === 0) return {}
    const result = await client.query<{ slug: string; thumbnail: string | null }>(
        `SELECT slug, thumbnail
         FROM cafes c
         WHERE c.slug = ANY($1::text[])
           AND ${publicCafeSql("c")}`,
        [uniqueSlugs],
    )
    const images: Record<string, string> = {}
    for (const row of result.rows) {
        const sized = sizedThumbnailUrl(row.thumbnail)
        if (sized) images[cleanText(row.slug, 80)] = sized
    }
    return images
}

function manilaDayKey(at: Date): string {
    const { year, month, day } = getManilaParts(at)
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

async function loadScheduledDailyCandidate(
    client: Client,
    at: Date,
): Promise<DailyCandidateRow | null> {
    const result = await client.query<DailyCandidateRow>(
        `SELECT
            c.slug,
            c.name,
            c.city_municipality AS city,
            c.price_level,
            c.operating_hours,
            s.average_rating
         FROM featured_schedules fs
         JOIN cafes c ON c.id = fs.cafe_id
         LEFT JOIN cafe_rating_stats s ON s.cafe_id = c.id
         WHERE fs.slot_type = 'hero'
           AND fs.is_active = true
           AND fs.start_date <= $1
           AND fs.end_date >= $1
           AND (c.is_chain = false OR c.is_chain IS NULL)
           AND ${publicCafeSql("c")}
         ORDER BY fs.priority DESC, fs.id ASC
         LIMIT 1`,
        [at],
    )
    return result.rows[0] ?? null
}

/**
 * The daily recommendation payload for `days` consecutive Manila days. A
 * scheduled hero feature wins for that day; otherwise the top-rated public
 * cafes rotate by Manila day of year, matching the System's daily featured
 * rule. Shared by every visitor.
 */
export async function loadDailyRecommendations(
    client: Client,
    now: Date,
    days: number,
): Promise<DailyItem[]> {
    const candidates = await client.query<DailyCandidateRow>(
        `SELECT
            c.slug,
            c.name,
            c.city_municipality AS city,
            c.price_level,
            c.operating_hours,
            s.average_rating
         FROM cafes c
         LEFT JOIN cafe_rating_stats s ON s.cafe_id = c.id
         WHERE c.is_hidden_gem = false
           AND c.is_chain = false
           AND c.thumbnail <> 'placeholder'
           AND ${publicCafeSql("c")}
         ORDER BY s.average_rating DESC NULLS LAST, c.slug ASC
         LIMIT 10`,
    )

    const items: DailyItem[] = []
    for (let offset = 0; offset < days; offset += 1) {
        const at = new Date(now.getTime() + offset * 24 * 60 * 60 * 1000)
        const date = manilaDayKey(at)
        let candidate = await loadScheduledDailyCandidate(client, at)
        let why = "Featured pick for today"
        if (!candidate && candidates.rows.length > 0) {
            const dayOfYear = getManilaDayOfYear(at)
            candidate =
                candidates.rows[dayOfYear % candidates.rows.length] ?? null
            why = "Rotating top-rated pick"
        }
        if (!candidate) {
            why = "No public recommendation available"
        }
        items.push({
            date,
            cafe: candidate ? mapDailyCafe(candidate, at) : null,
            why,
        })
    }
    return items
}

export interface LeaderboardItem {
    rank: number
    cafe: {
        slug: string
        name: string
        rating: number | null
        thumbnail_url?: string | null
    }
    slug: string
    name: string
    city?: string
    score: number
    visit_count: number
    review_count: number
    avg_rating: number | null
    delta: number
}

interface LeaderboardRow {
    cafe_id: string
    name: string
    slug: string
    city: string | null
    thumbnail: string | null
    visit_count: number | string | null
    unique_visitors: number | string | null
    review_count: number | string | null
    avg_rating: number | string | null
    likes_count: number | string | null
    page_views: number | string | null
}

function applyTieRanking<T extends { score: number }>(
    entries: T[],
): Array<T & { rank: number }> {
    const result: Array<T & { rank: number }> = []
    let currentRank = 1
    for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index]!
        const previous = entries[index - 1]
        if (index > 0 && previous && entry.score !== previous.score) {
            currentRank += 1
        }
        result.push({ ...entry, rank: currentRank })
    }
    return result
}

/**
 * Top three of the current Manila month's cafe leaderboard. Uses the same
 * weights as the explore leaderboard so the widget and the full board agree.
 */
export async function loadLeaderboard(
    client: Client,
    now: Date,
): Promise<LeaderboardItem[]> {
    const yearMonth = currentMonthKey(now)
    if (!parseYearMonth(yearMonth)) return []
    const window = getMonthWindow(formatYearMonthKey(parseYearMonth(yearMonth)!))
    if (!window) return []

    const rows = await client.query<LeaderboardRow>(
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
            c.id AS cafe_id,
            c.name,
            c.slug,
            c.city_municipality AS city,
            c.thumbnail,
            coalesce(monthly_visits.visit_count, 0) AS visit_count,
            coalesce(monthly_visits.unique_visitors, 0) AS unique_visitors,
            coalesce(monthly_reviews.review_count, 0) AS review_count,
            monthly_reviews.avg_rating,
            coalesce(monthly_reviews.likes_count, 0) AS likes_count,
            coalesce(monthly_page_views.page_views, 0) AS page_views
         FROM cafes c
         LEFT JOIN monthly_visits ON monthly_visits.cafe_id = c.id
         LEFT JOIN monthly_reviews ON monthly_reviews.cafe_id = c.id
         LEFT JOIN monthly_page_views ON monthly_page_views.cafe_id = c.id
         WHERE ${publicCafeSql("c")}
           AND (
                coalesce(monthly_visits.visit_count, 0)
                + coalesce(monthly_reviews.review_count, 0)
                + coalesce(monthly_page_views.page_views, 0)
           ) > 0`,
        [window.startUtc, window.endUtc],
    )

    const scored = rows.rows.map((row) => {
        const visitCount = Number(row.visit_count) || 0
        const uniqueVisitors = Number(row.unique_visitors) || 0
        const reviewCount = Number(row.review_count) || 0
        const avgRating =
            row.avg_rating === null || row.avg_rating === undefined
                ? null
                : Number(row.avg_rating)
        const likesCount = Number(row.likes_count) || 0
        const pageViews = Number(row.page_views) || 0
        const score =
            visitCount * 3 +
            uniqueVisitors * 2 +
            reviewCount * 5 +
            (avgRating ?? 0) * 10 +
            likesCount +
            pageViews * 0.5
        return {
            slug: cleanText(row.slug, 80),
            name: cleanText(row.name, 60),
            city: cleanText(row.city, 40),
            thumbnailUrl: sizedThumbnailUrl(row.thumbnail),
            score: Math.round(score),
            visitCount,
            reviewCount,
            avgRating: avgRating === null ? null : Math.round(avgRating * 10) / 10,
        }
    })

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        const byName = a.name.localeCompare(b.name)
        if (byName !== 0) return byName
        return a.slug.localeCompare(b.slug)
    })

    const ranked = applyTieRanking(scored.slice(0, WIDGET_LEADERBOARD_LIMIT))
    return ranked.map((entry) => ({
        rank: entry.rank,
        cafe: {
            slug: entry.slug,
            name: entry.name,
            rating: entry.avgRating,
            thumbnail_url: entry.thumbnailUrl,
        },
        slug: entry.slug,
        name: entry.name,
        city: entry.city,
        score: entry.score,
        visit_count: entry.visitCount,
        review_count: entry.reviewCount,
        avg_rating: entry.avgRating,
        delta: 0,
    }))
}

export interface ActivityItem {
    id?: string
    type: "visit" | "review"
    action: "visit" | "review"
    user: {
        username: string
        display_name: string
        avatar_url?: string | null
        is_supporter: boolean
    }
    cafe: { slug: string; name: string; thumbnail_url?: string | null }
    at: string
    rating?: number | null
    excerpt?: string | null
}

interface ActivityRow {
    action: "visit" | "review"
    id: string
    at: Date | string
    rating: number | null
    comment: string | null
    username: string | null
    display_name: string | null
    avatar_url: string | null
    is_supporter: boolean | null
    supporter_expires_at: Date | string | null
    cafe_slug: string
    cafe_name: string
    cafe_thumbnail: string | null
}

function cleanRating(value: number | null): number | null {
    return value === null ? null : Number(value)
}

function mapActivityRow(row: ActivityRow, now: Date): ActivityItem {
    const item: ActivityItem = {
        id: String(row.id),
        type: row.action,
        action: row.action,
        user: {
            username: cleanText(row.username, 50),
            display_name: cleanText(row.display_name, 60),
            avatar_url: sizedAvatarUrl(row.avatar_url),
            is_supporter: isActiveSupporterRow(row, now),
        },
        cafe: {
            slug: cleanText(row.cafe_slug, 80),
            name: cleanText(row.cafe_name, 60),
            thumbnail_url: sizedThumbnailUrl(row.cafe_thumbnail),
        },
        at: iso(row.at) ?? new Date(0).toISOString(),
    }
    if (row.action === "review") {
        item.rating = cleanRating(row.rating)
    }
    item.excerpt =
        row.action === "review"
            ? nullableCleanText(row.comment, WIDGET_REVIEW_EXCERPT_MAX_LENGTH)
            : null
    return item
}

/** Copy only public payload fields (drops pool-only actorId / isPrivate flags). */
export function copyActivityItem(item: ActivityItem): ActivityItem {
    const clean: ActivityItem = {
        type: item.type,
        action: item.action,
        user: {
            username: item.user.username,
            display_name: item.user.display_name,
            avatar_url: item.user.avatar_url ?? null,
            is_supporter: item.user.is_supporter,
        },
        cafe: {
            slug: item.cafe.slug,
            name: item.cafe.name,
            thumbnail_url: item.cafe.thumbnail_url ?? null,
        },
        at: item.at,
    }
    if (item.rating !== undefined) {
        clean.rating = item.rating === null ? null : Number(item.rating)
    }
    clean.excerpt = item.excerpt ?? null
    return clean
}

export async function loadRecentActivity(
    client: Client,
    viewerId: string,
    now: Date,
    limit: number = WIDGET_ACTIVITY_LIMIT,
): Promise<ActivityItem[]> {
    const result = await client.query<ActivityRow>(
        `SELECT action, id, at, rating, comment, username, display_name, avatar_url,
                is_supporter, supporter_expires_at, cafe_slug, cafe_name, cafe_thumbnail
         FROM (
            SELECT
                'visit'::text AS action,
                cv.id::text AS id,
                cv.visited_at AS at,
                NULL::integer AS rating,
                NULL::text AS comment,
                u.username AS username,
                u.name AS display_name,
                u.image AS avatar_url,
                u.is_supporter AS is_supporter,
                u.supporter_expires_at AS supporter_expires_at,
                c.slug AS cafe_slug,
                c.name AS cafe_name,
                c.thumbnail AS cafe_thumbnail
            FROM cafe_visits cv
            JOIN "user" u ON u.id = cv.user_id
            JOIN cafes c ON c.id = cv.cafe_id
            WHERE ${publicCafeSql("c")}
              AND u.deleted_at IS NULL
              AND (
                  coalesce(u.is_private, false) = false
                  OR u.id = $1::uuid
                  OR EXISTS (
                      SELECT 1 FROM user_follows uf
                      WHERE uf.follower_id = $1::uuid
                        AND uf.following_id = u.id
                  )
              )
            UNION ALL
            SELECT
                'review'::text AS action,
                r.id::text AS id,
                r.created_at AS at,
                r.rating AS rating,
                r.comment AS comment,
                u.username AS username,
                u.name AS display_name,
                u.image AS avatar_url,
                u.is_supporter AS is_supporter,
                u.supporter_expires_at AS supporter_expires_at,
                c.slug AS cafe_slug,
                c.name AS cafe_name,
                c.thumbnail AS cafe_thumbnail
            FROM reviews r
            JOIN "user" u ON u.id = r.user_id
            JOIN cafes c ON c.id = r.cafe_id
            WHERE r.status = 'published'
              AND ${publicCafeSql("c")}
              AND u.deleted_at IS NULL
              AND (
                  coalesce(u.is_private, false) = false
                  OR u.id = $1::uuid
                  OR EXISTS (
                      SELECT 1 FROM user_follows uf
                      WHERE uf.follower_id = $1::uuid
                        AND uf.following_id = u.id
                  )
              )
         ) AS recent
         ORDER BY at DESC NULLS LAST, action ASC, id DESC
         LIMIT $2`,
        [viewerId, limit],
    )

    return result.rows.map((row) => mapActivityRow(row, now))
}

export interface BlogWidgetItem {
    slug: string
    title: string
    excerpt: string | null
    published_at: string | null
    category: string | null
    url: string
    cover_url?: string | null
}

interface BlogRow {
    slug: string
    title: string
    excerpt: string | null
    published_at: Date | string | null
    category: string | null
    cover_image: string | null
}

export async function loadRecentBlogs(
    client: Client,
    siteBase: string,
    limit: number = WIDGET_BLOG_LIMIT,
): Promise<BlogWidgetItem[]> {
    const showTest = shouldShowTestCafes()
    const excludeTestReference = showTest
        ? ""
        : `AND (
                bp.cafe_id IS NULL
                OR NOT EXISTS (
                    SELECT 1 FROM cafes tc
                    WHERE tc.id = bp.cafe_id AND tc.is_test = true
                )
           )`
    const result = await client.query<BlogRow>(
        `SELECT bp.slug, bp.title, bp.excerpt, bp.published_at, bp.category, bp.cover_image
         FROM blog_posts bp
         WHERE bp.status = 'published'
           ${excludeTestReference}
         ORDER BY bp.published_at DESC NULLS LAST, bp.slug ASC
         LIMIT $1`,
        [limit],
    )
    const base = siteBase.replace(/\/+$/, "")
    return result.rows.map((row) => ({
        slug: cleanText(row.slug, 80),
        title: cleanText(row.title, 80),
        excerpt: nullableCleanText(row.excerpt, 120),
        published_at: iso(row.published_at),
        category: nullableCleanText(row.category, 24),
        url: `${base}/blog/${encodeURIComponent(cleanText(row.slug, 80))}`,
        cover_url: sizedCoverUrl(row.cover_image),
    }))
}

export interface NearbyWidgetItem {
    slug: string
    name: string
    distance_m: number
    city: string
    price_level: string
    rating: number | null
    thumbnail_url?: string | null
}

interface NearbyRow {
    slug: string
    name: string
    city: string
    price_level: string
    average_rating: number | string | null
    distance: number | string
    thumbnail: string | null
}

export async function loadNearbyCafes(
    client: Client,
    lat: number,
    lng: number,
    limit: number = WIDGET_NEARBY_LIMIT,
): Promise<NearbyWidgetItem[]> {
    const distanceSql = `(6371000 * 2 * asin(sqrt(
        power(sin(radians((c.lat::double precision - $1::double precision) / 2)), 2) +
        cos(radians($1::double precision)) *
        cos(radians(c.lat::double precision)) *
        power(sin(radians((c.lng::double precision - $2::double precision) / 2)), 2)
    )))`
    const result = await client.query<NearbyRow>(
        `SELECT
            c.slug,
            c.name,
            c.city_municipality AS city,
            c.price_level,
            s.average_rating,
            c.thumbnail,
            ${distanceSql} AS distance
         FROM cafes c
         LEFT JOIN cafe_rating_stats s ON s.cafe_id = c.id
         WHERE c.lat IS NOT NULL
           AND c.lng IS NOT NULL
           AND ${publicCafeSql("c")}
         ORDER BY distance ASC, c.slug ASC
         LIMIT $3`,
        [lat, lng, limit],
    )
    return result.rows.map((row) => ({
        slug: cleanText(row.slug, 80),
        name: cleanText(row.name, 60),
        distance_m: Math.max(0, Math.round(Number(row.distance))),
        city: cleanText(row.city, 40),
        price_level: cleanText(row.price_level, 16),
        rating: round1(row.average_rating),
        thumbnail_url: sizedThumbnailUrl(row.thumbnail),
    }))
}

export interface JourneyBadge {
    name: string
    rarity: string
    awarded_at: string | null
    key?: string
    icon_key?: string | null
}

export interface RecentVisitItem {
    slug: string
    name: string
    thumbnail_url: string | null
    visited_at: string
    visit_count: number
}

export interface JourneySummary {
    visited: number
    visits: number
    reviews: number
    badges: number
    badge_list: JourneyBadge[]
    streak: number
    next_milestone: string | null
    recent_visits: RecentVisitItem[]
}

interface BadgeMetadataShape {
    icon_name?: unknown
    icon?: unknown
    key?: unknown
}

function badgeMetadataObject(metadata: unknown): BadgeMetadataShape | null {
    if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
        return null
    }
    return metadata as BadgeMetadataShape
}

function nonEmptyTrimmed(value: unknown): string | null {
    if (typeof value !== "string") return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

export function badgeIconKey(metadata: unknown): string | null {
    const record = badgeMetadataObject(metadata)
    if (!record) return null
    return nonEmptyTrimmed(record.icon_name) ?? nonEmptyTrimmed(record.icon)
}

export function badgeKeyFor(name: string, metadata: unknown): string {
    const record = badgeMetadataObject(metadata)
    const explicit = record ? nonEmptyTrimmed(record.key) : null
    if (explicit) return explicit.slice(0, 60)
    const slug = cleanText(name, 60)
        .normalize("NFKD")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
    return slug || "badge"
}

interface JourneyBadgeRow {
    name: string
    rarity: string
    awarded_at: Date | string | null
    metadata: unknown
}

function mapJourneyBadgeRow(row: JourneyBadgeRow): JourneyBadge {
    const name = cleanText(row.name, 60)
    return {
        name,
        rarity: cleanText(row.rarity, 16),
        awarded_at: iso(row.awarded_at),
        key: badgeKeyFor(name, row.metadata),
        icon_key: badgeIconKey(row.metadata),
    }
}

interface RecentVisitRow {
    user_id: string
    slug: string
    name: string
    thumbnail: string | null
    visit_count: number | string
    last_visited_at: Date | string | null
}

function mapRecentVisitRow(row: RecentVisitRow): RecentVisitItem {
    return {
        slug: cleanText(row.slug, 80),
        name: cleanText(row.name, 60),
        thumbnail_url: sizedThumbnailUrl(row.thumbnail),
        visited_at: iso(row.last_visited_at) ?? new Date(0).toISOString(),
        visit_count: Number(row.visit_count) || 0,
    }
}

function shiftDayKey(dayKey: string, deltaDays: number): string {
    const [year, month, day] = dayKey.split("-").map(Number)
    const shifted = new Date(
        Date.UTC(year!, month! - 1, day!) + deltaDays * 24 * 60 * 60 * 1000,
    )
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`
}

function nextMilestone(input: {
    visits: number
    visited: number
    reviews: number
    badges: number
}): string | null {
    for (const target of [5, 10, 20, 50]) {
        if (input.visits < target) {
            const remaining = target - input.visits
            return `${remaining} more ${remaining === 1 ? "visit" : "visits"} to ${target} visits`
        }
    }
    for (const target of [5, 10, 25]) {
        if (input.reviews < target) {
            const remaining = target - input.reviews
            return `${remaining} more ${remaining === 1 ? "review" : "reviews"} to ${target} reviews`
        }
    }
    for (const target of [3, 5, 10]) {
        if (input.badges < target) {
            const remaining = target - input.badges
            return `${remaining} more ${remaining === 1 ? "badge" : "badges"} to ${target} badges`
        }
    }
    return null
}

export async function loadJourney(
    client: Client,
    userId: string,
    now: Date,
): Promise<JourneySummary> {
    const summaries = await loadJourneySummaries(client, [userId], now)
    return (
        summaries.get(userId) ?? {
            visited: 0,
            visits: 0,
            reviews: 0,
            badges: 0,
            badge_list: [],
            streak: 0,
            next_milestone: nextMilestone({
                visits: 0,
                visited: 0,
                reviews: 0,
                badges: 0,
            }),
            recent_visits: [],
        }
    )
}


export interface ActivityPoolItem extends ActivityItem {
    actorId: string
    isPrivate: boolean
}

interface ActivityPoolRow extends ActivityRow {
    actor_id: string
    is_private: boolean | null
}

export async function loadRecentActivityPool(
    client: Client,
    now: Date,
    limit: number = 1000,
): Promise<ActivityPoolItem[]> {
    const result = await client.query<ActivityPoolRow>(
        `SELECT action, id, at, rating, comment, actor_id, is_private, username, display_name, avatar_url,
                is_supporter, supporter_expires_at, cafe_slug, cafe_name, cafe_thumbnail
         FROM (
            SELECT
                'visit'::text AS action,
                cv.id::text AS id,
                cv.visited_at AS at,
                NULL::integer AS rating,
                NULL::text AS comment,
                u.id AS actor_id,
                coalesce(u.is_private, false) AS is_private,
                u.username AS username,
                u.name AS display_name,
                u.image AS avatar_url,
                u.is_supporter AS is_supporter,
                u.supporter_expires_at AS supporter_expires_at,
                c.slug AS cafe_slug,
                c.name AS cafe_name,
                c.thumbnail AS cafe_thumbnail
            FROM cafe_visits cv
            JOIN "user" u ON u.id = cv.user_id
            JOIN cafes c ON c.id = cv.cafe_id
            WHERE ${publicCafeSql("c")}
              AND u.deleted_at IS NULL
            UNION ALL
            SELECT
                'review'::text AS action,
                r.id::text AS id,
                r.created_at AS at,
                r.rating AS rating,
                r.comment AS comment,
                u.id AS actor_id,
                coalesce(u.is_private, false) AS is_private,
                u.username AS username,
                u.name AS display_name,
                u.image AS avatar_url,
                u.is_supporter AS is_supporter,
                u.supporter_expires_at AS supporter_expires_at,
                c.slug AS cafe_slug,
                c.name AS cafe_name,
                c.thumbnail AS cafe_thumbnail
            FROM reviews r
            JOIN "user" u ON u.id = r.user_id
            JOIN cafes c ON c.id = r.cafe_id
            WHERE r.status = 'published'
              AND ${publicCafeSql("c")}
              AND u.deleted_at IS NULL
         ) AS recent
         ORDER BY at DESC NULLS LAST, action ASC, id DESC
         LIMIT $1`,
        [limit],
    )
    return result.rows.map((row) => ({
        ...mapActivityRow(row, now),
        actorId: row.actor_id,
        isPrivate: Boolean(row.is_private),
    }))
}

function computeStreakFromDays(days: readonly string[], today: string): number {
    const visitedDays = new Set(days)
    let cursor = today
    if (!visitedDays.has(today)) {
        const yesterday = shiftDayKey(today, -1)
        cursor = visitedDays.has(yesterday) ? yesterday : ""
    }
    let streak = 0
    while (cursor && visitedDays.has(cursor)) {
        streak += 1
        cursor = shiftDayKey(cursor, -1)
    }
    return streak
}

export async function loadJourneySummaries(
    client: Client,
    userIds: readonly string[],
    now: Date,
): Promise<Map<string, JourneySummary>> {
    const summaries = new Map<string, JourneySummary>()
    const ids = [...new Set(userIds)]
    if (ids.length === 0) return summaries

    const visitsResult = await client.query<{
        user_id: string
        visits: number | string
        visited: number | string
    }>(
        `SELECT
            cv.user_id,
            count(*)::int AS visits,
            count(DISTINCT cv.cafe_id)::int AS visited
         FROM cafe_visits cv
         JOIN cafes c ON c.id = cv.cafe_id
         WHERE cv.user_id = ANY($1::uuid[])
           AND ${publicCafeSql("c")}
         GROUP BY cv.user_id`,
        [ids],
    )
    const visitsByUser = new Map<
        string,
        { visits: number; visited: number }
    >()
    for (const row of visitsResult.rows) {
        visitsByUser.set(row.user_id, {
            visits: Number(row.visits ?? 0),
            visited: Number(row.visited ?? 0),
        })
    }

    const daysResult = await client.query<{ user_id: string; day: string }>(
        `SELECT user_id, day
         FROM (
             SELECT user_id, day,
                    row_number() OVER (PARTITION BY user_id ORDER BY day DESC) AS rn
             FROM (
                 SELECT DISTINCT
                     cv.user_id,
                     ((cv.visited_at AT TIME ZONE 'Asia/Manila')::date)::text AS day
                 FROM cafe_visits cv
                 JOIN cafes c ON c.id = cv.cafe_id
                 WHERE cv.user_id = ANY($1::uuid[])
                   AND ${publicCafeSql("c")}
             ) AS distinct_days
         ) AS ranked_days
         WHERE rn <= 366
         ORDER BY user_id ASC, day DESC`,
        [ids],
    )
    const daysByUser = new Map<string, string[]>()
    for (const row of daysResult.rows) {
        const list = daysByUser.get(row.user_id) ?? []
        if (list.length < 366) list.push(row.day)
        daysByUser.set(row.user_id, list)
    }

    const reviewsResult = await client.query<{
        user_id: string
        count: number | string
    }>(
        `SELECT r.user_id, count(*)::int AS count
         FROM reviews r
         JOIN cafes c ON c.id = r.cafe_id
         WHERE r.user_id = ANY($1::uuid[])
           AND r.status = 'published'
           AND ${publicCafeSql("c")}
         GROUP BY r.user_id`,
        [ids],
    )
    const reviewsByUser = new Map<string, number>()
    for (const row of reviewsResult.rows) {
        reviewsByUser.set(row.user_id, Number(row.count ?? 0))
    }

    const badgeResult = await client.query<{
        user_id: string
        name: string
        rarity: string
        awarded_at: Date | string | null
        metadata: unknown
        total_count: number | string
    }>(
        `SELECT user_id, name, rarity, awarded_at, metadata, total_count
         FROM (
             SELECT ub.user_id,
                    bd.name, bd.rarity, ub.awarded_at, bd.metadata,
                    count(*) OVER (PARTITION BY ub.user_id)::int AS total_count,
                    row_number() OVER (
                        PARTITION BY ub.user_id
                        ORDER BY ub.awarded_at DESC NULLS LAST, bd.name ASC
                    ) AS rn
             FROM user_badges ub
             JOIN badge_definitions bd ON bd.id = ub.badge_id
             WHERE ub.user_id = ANY($1::uuid[])
         ) AS ranked_badges
         WHERE rn <= $2
         ORDER BY user_id ASC, rn ASC`,
        [ids, WIDGET_BADGE_LIST_LIMIT],
    )
    const badgeCounts = new Map<string, number>()
    const badgeLists = new Map<string, JourneyBadge[]>()
    for (const row of badgeResult.rows) {
        badgeCounts.set(row.user_id, Number(row.total_count ?? 0))
        const list = badgeLists.get(row.user_id) ?? []
        if (list.length < WIDGET_BADGE_LIST_LIMIT) {
            list.push(mapJourneyBadgeRow(row))
            badgeLists.set(row.user_id, list)
        }
    }

    const recentVisitResult = await client.query<RecentVisitRow>(
        `SELECT user_id, slug, name, thumbnail, visit_count, last_visited_at
         FROM (
             SELECT cv.user_id,
                    c.slug,
                    c.name,
                    c.thumbnail,
                    count(cv.id)::int AS visit_count,
                    max(cv.visited_at) AS last_visited_at,
                    row_number() OVER (
                        PARTITION BY cv.user_id
                        ORDER BY max(cv.visited_at) DESC NULLS LAST, c.slug ASC
                    ) AS rn
             FROM cafe_visits cv
             JOIN cafes c ON c.id = cv.cafe_id
             WHERE cv.user_id = ANY($1::uuid[])
               AND ${publicCafeSql("c")}
             GROUP BY cv.user_id, c.id, c.slug, c.name, c.thumbnail
         ) AS ranked_visits
         WHERE rn <= $2
         ORDER BY user_id ASC, rn ASC`,
        [ids, WIDGET_RECENT_VISITS_LIMIT],
    )
    const recentVisitsByUser = new Map<string, RecentVisitRow[]>()
    for (const row of recentVisitResult.rows) {
        const list = recentVisitsByUser.get(row.user_id) ?? []
        list.push(row)
        recentVisitsByUser.set(row.user_id, list)
    }
    for (const [userId, list] of recentVisitsByUser) {
        list.sort((a, b) => {
            const byTime =
                new Date(b.last_visited_at ?? 0).getTime() -
                new Date(a.last_visited_at ?? 0).getTime()
            if (byTime !== 0) return byTime
            return a.slug.localeCompare(b.slug)
        })
        recentVisitsByUser.set(userId, list.slice(0, WIDGET_RECENT_VISITS_LIMIT))
    }

    const today = currentDayKey(now)
    for (const userId of ids) {
        const visitStats = visitsByUser.get(userId) ?? { visits: 0, visited: 0 }
        const reviews = reviewsByUser.get(userId) ?? 0
        const badges = badgeCounts.get(userId) ?? 0
        const days = daysByUser.get(userId) ?? []
        summaries.set(userId, {
            visited: visitStats.visited,
            visits: visitStats.visits,
            reviews,
            badges,
            badge_list: badgeLists.get(userId) ?? [],
            streak: computeStreakFromDays(days, today),
            next_milestone: nextMilestone({
                visits: visitStats.visits,
                visited: visitStats.visited,
                reviews,
                badges,
            }),
            recent_visits: (recentVisitsByUser.get(userId) ?? []).map(
                mapRecentVisitRow,
            ),
        })
    }
    return summaries
}
