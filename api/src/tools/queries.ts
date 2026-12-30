import { sql, type SQL } from "drizzle-orm"
import { withPlatformDatabase } from "../platform/database"
import {
    escapeLikePattern,
    excludeTestCafeReferences,
    publicCafeConditions,
} from "./filters"
import { CAFE_SUMMARY_MAX_BYTES } from "./limits"
import {
    siteUrl,
    toNullablePlainText,
    toPlainText,
    truncateText,
} from "./text"
import { compactWeeklySchedule, isCafeOpenNow } from "./time"

export interface CafeSearchResult {
    slug: string
    name: string
    city: string
    rating: number | null
    price: string
    open_now: boolean
    tags: string[]
    url: string
}

export interface CafeSearchInput {
    databaseUrl: string | undefined
    q?: string
    lat?: number
    lng?: number
    limit: number
    siteBase: string
    now?: Date
}

function rowsOf<T>(result: unknown): T[] {
    return (result as { rows?: T[] }).rows ?? []
}

function roundRating(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return null
    return Math.round(numeric * 10) / 10
}

function distanceMetersExpression(lat: number, lng: number): SQL {
    return sql`(6371000 * 2 * asin(sqrt(
        power(sin(radians((cafes.lat::double precision - ${lat}::double precision) / 2)), 2) +
        cos(radians(${lat}::double precision)) *
        cos(radians(cafes.lat::double precision)) *
        power(sin(radians((cafes.lng::double precision - ${lng}::double precision) / 2)), 2)
    )))`
}

function whereClause(conditions: SQL[]): SQL {
    return sql.join(conditions, sql` AND `)
}

export async function searchCafes(
    input: CafeSearchInput,
): Promise<CafeSearchResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const conditions: SQL[] = [...publicCafeConditions()]

        if (input.q && input.q.length > 0) {
            const pattern = `%${escapeLikePattern(input.q)}%`
            conditions.push(
                sql`(cafes.name ILIKE ${pattern} ESCAPE '\\'
                    OR cafes.city_municipality ILIKE ${pattern} ESCAPE '\\'
                    OR cafes.province ILIKE ${pattern} ESCAPE '\\'
                    OR coalesce(cafes.area, '') ILIKE ${pattern} ESCAPE '\\'
                    OR coalesce(array_to_string(cafes.tags, ' '), '') ILIKE ${pattern} ESCAPE '\\')`,
            )
        }

        const orderBy =
            input.lat !== undefined && input.lng !== undefined
                ? sql`${distanceMetersExpression(input.lat, input.lng)} ASC, cafes.slug ASC`
                : sql`cafes.is_verified DESC, cafe_rating_stats.average_rating DESC NULLS LAST, cafes.slug ASC`

        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.city_municipality AS city,
                   cafes.price_level AS price,
                   cafes.tags,
                   cafes.operating_hours AS operating_hours,
                   cafe_rating_stats.average_rating AS average_rating
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause(conditions)}
            ORDER BY ${orderBy}
            LIMIT ${input.limit}
        `)

        interface Row {
            slug: string
            name: string
            city: string
            price: string
            tags: string[] | null
            operating_hours: unknown
            average_rating: number | string | null
        }

        const now = input.now ?? new Date()
        return rowsOf<Row>(result).map((row) => ({
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 80),
            city: toPlainText(row.city, 60),
            rating: roundRating(row.average_rating),
            price: row.price,
            open_now: isCafeOpenNow(row.operating_hours, now),
            tags: (row.tags ?? [])
                .map((tag) => toPlainText(tag, 24))
                .filter((tag) => tag.length > 0)
                .slice(0, 5),
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.slug)}`,
            ),
        }))
    })
}

export interface CafeSummary {
    slug: string
    name: string
    city: string
    prov: string
    addr: string
    desc?: string
    lat?: number | null
    lng?: number | null
    price: string
    rating: number | null
    reviews: number
    open_now: boolean
    tags?: string[]
    brew?: string[]
    url: string
}

export interface CafeSummaryInput {
    databaseUrl: string | undefined
    slug: string
    siteBase: string
    now?: Date
}

function roundCoordinate(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return null
    return Math.round(numeric * 100000) / 100000
}

function fitCafeSummary(summary: CafeSummary): CafeSummary {
    const size = () => Buffer.byteLength(JSON.stringify(summary), "utf8")
    const steps: Array<() => void> = [
        () => {
            delete summary.desc
        },
        () => {
            if (summary.tags && summary.tags.length > 2) {
                summary.tags = summary.tags.slice(0, 2)
            }
        },
        () => {
            delete summary.tags
        },
        () => {
            delete summary.brew
        },
        () => {
            summary.addr = truncateText(summary.addr, 60)
        },
        () => {
            summary.name = truncateText(summary.name, 40)
        },
        () => {
            summary.city = truncateText(summary.city, 20)
            summary.prov = truncateText(summary.prov, 20)
        },
        () => {
            summary.addr = truncateText(summary.addr, 30)
        },
        () => {
            summary.name = truncateText(summary.name, 20)
        },
        () => {
            summary.city = truncateText(summary.city, 8)
            summary.prov = truncateText(summary.prov, 8)
        },
        () => {
            summary.addr = truncateText(summary.addr, 8)
        },
    ]

    for (const step of steps) {
        if (size() <= CAFE_SUMMARY_MAX_BYTES) break
        step()
    }
    if (size() > CAFE_SUMMARY_MAX_BYTES) {
        delete summary.lat
        delete summary.lng
    }
    return summary
}

export async function getCafeSummary(
    input: CafeSummaryInput,
): Promise<CafeSummary | null> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.city_municipality AS city,
                   cafes.province AS prov,
                   cafes.address_display AS addr,
                   cafes.description AS desc,
                   cafes.lat,
                   cafes.lng,
                   cafes.price_level AS price,
                   cafes.tags,
                   cafes.brew_methods AS brew,
                   cafes.operating_hours AS operating_hours,
                   cafe_rating_stats.average_rating AS average_rating,
                   cafe_rating_stats.total_reviews AS total_reviews
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause([...publicCafeConditions(), sql`cafes.slug = ${input.slug}`])}
            LIMIT 1
        `)

        interface Row {
            slug: string
            name: string
            city: string
            prov: string
            addr: string
            desc: string | null
            lat: number | string | null
            lng: number | string | null
            price: string
            tags: string[] | null
            brew: string[] | null
            operating_hours: unknown
            average_rating: number | string | null
            total_reviews: number | string | null
        }

        const row = rowsOf<Row>(result)[0]
        if (!row) return null

        const desc = toNullablePlainText(row.desc, 80)
        const tags = (row.tags ?? [])
            .map((tag) => toPlainText(tag, 20))
            .filter((tag) => tag.length > 0)
            .slice(0, 4)
        const brew = (row.brew ?? [])
            .map((method) => toPlainText(method, 16))
            .filter((method) => method.length > 0)
            .slice(0, 3)

        const summary: CafeSummary = {
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 60),
            city: toPlainText(row.city, 40),
            prov: toPlainText(row.prov, 40),
            addr: toPlainText(row.addr, 100),
            ...(desc ? { desc } : {}),
            lat: roundCoordinate(row.lat),
            lng: roundCoordinate(row.lng),
            price: row.price,
            rating: roundRating(row.average_rating),
            reviews: Number(row.total_reviews ?? 0),
            open_now: isCafeOpenNow(
                row.operating_hours,
                input.now ?? new Date(),
            ),
            ...(tags.length > 0 ? { tags } : {}),
            ...(brew.length > 0 ? { brew } : {}),
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.slug)}`,
            ),
        }
        return fitCafeSummary(summary)
    })
}

export interface MenuSearchResult {
    cafe_slug: string
    item: string
    price: number
    url: string
}

export interface MenuSearchInput {
    databaseUrl: string | undefined
    q: string
    limit: number
    siteBase: string
}

interface MenuSearchRow {
    id: string
    cafe_slug: string
    item_name: string
    price: number | string
}

async function menuSearchRows(
    input: Omit<MenuSearchInput, "siteBase">,
): Promise<MenuSearchRow[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const pattern = `%${escapeLikePattern(input.q)}%`
        const conditions: SQL[] = [
            ...publicCafeConditions(),
            sql`cafe_menu_items.is_available = true`,
            sql`cafe_menu_items.name ILIKE ${pattern} ESCAPE '\\'`,
        ]
        const result = await db.execute(sql`
            SELECT cafe_menu_items.id,
                   cafes.slug AS cafe_slug,
                   cafe_menu_items.name AS item_name,
                   cafe_menu_items.price AS price
            FROM cafe_menu_items
            JOIN cafes ON cafes.id = cafe_menu_items.cafe_id
            WHERE ${whereClause(conditions)}
            ORDER BY lower(cafe_menu_items.name),
                     cafes.slug ASC,
                     cafe_menu_items.id ASC
            LIMIT ${input.limit}
        `)

        return rowsOf<MenuSearchRow>(result)
    })
}

export async function searchMenuItems(
    input: MenuSearchInput,
): Promise<MenuSearchResult[]> {
    const rows = await menuSearchRows(input)
    return rows.map((row) => ({
        cafe_slug: toPlainText(row.cafe_slug, 80),
        item: toPlainText(row.item_name, 60),
        price: Number(row.price),
        url: siteUrl(
            input.siteBase,
            `/cafes/${encodeURIComponent(row.cafe_slug)}/menu`,
        ),
    }))
}

/** The ids behind `searchMenuItems`, in the same order. */
export async function searchMenuItemIds(
    input: Omit<MenuSearchInput, "siteBase">,
): Promise<string[]> {
    return (await menuSearchRows(input)).map((row) => row.id)
}

export interface NearbyCafeResult {
    slug: string
    name: string
    distance_m: number
    price: string
    url: string
}

export interface NearbyInput {
    databaseUrl: string | undefined
    lat: number
    lng: number
    radiusM: number
    limit: number
    siteBase: string
}

export async function findNearbyCafes(
    input: NearbyInput,
): Promise<NearbyCafeResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const distance = distanceMetersExpression(input.lat, input.lng)
        const conditions: SQL[] = [
            ...publicCafeConditions(),
            sql`cafes.lat IS NOT NULL`,
            sql`cafes.lng IS NOT NULL`,
            sql`${distance} <= ${input.radiusM}::double precision`,
        ]
        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.price_level AS price,
                   ${distance} AS distance_m
            FROM cafes
            WHERE ${whereClause(conditions)}
            ORDER BY ${distance} ASC, cafes.slug ASC
            LIMIT ${input.limit}
        `)

        interface Row {
            slug: string
            name: string
            price: string
            distance_m: number | string
        }

        return rowsOf<Row>(result).map((row) => ({
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 60),
            distance_m: Math.max(0, Math.round(Number(row.distance_m))),
            price: row.price,
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.slug)}`,
            ),
        }))
    })
}

export interface BlogSearchResult {
    slug: string
    title: string
    excerpt: string | null
    published_at: string | null
    url: string
}

export interface BlogSearchInput {
    databaseUrl: string | undefined
    q: string
    limit: number
    siteBase: string
}

export async function searchBlogs(
    input: BlogSearchInput,
): Promise<BlogSearchResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const pattern = `%${escapeLikePattern(input.q)}%`
        const conditions: SQL[] = [
            sql`blog_posts.status = 'published'`,
            excludeTestCafeReferences("blog_posts.cafe_id"),
            sql`(blog_posts.title ILIKE ${pattern} ESCAPE '\\'
                OR coalesce(blog_posts.excerpt, '') ILIKE ${pattern} ESCAPE '\\'
                OR blog_posts.content ILIKE ${pattern} ESCAPE '\\')`,
        ]
        const result = await db.execute(sql`
            SELECT blog_posts.slug,
                   blog_posts.title,
                   blog_posts.excerpt,
                   blog_posts.content,
                   blog_posts.published_at AS published_at
            FROM blog_posts
            WHERE ${whereClause(conditions)}
            ORDER BY blog_posts.published_at DESC NULLS LAST,
                     blog_posts.slug ASC,
                     blog_posts.id ASC
            LIMIT ${input.limit}
        `)

        interface Row {
            slug: string
            title: string
            excerpt: string | null
            content: string
            published_at: Date | string | null
        }

        return rowsOf<Row>(result).map((row) => {
            const excerpt =
                toNullablePlainText(row.excerpt, 160) ??
                toNullablePlainText(row.content, 160)
            return {
                slug: toPlainText(row.slug, 80),
                title: toPlainText(row.title, 100),
                excerpt,
                published_at:
                    row.published_at instanceof Date
                        ? row.published_at.toISOString()
                        : row.published_at
                          ? new Date(row.published_at).toISOString()
                          : null,
                url: siteUrl(
                    input.siteBase,
                    `/blog/${encodeURIComponent(row.slug)}`,
                ),
            }
        })
    })
}

// ============================================================================
// Extended grounding tools (ticket 10)
// ============================================================================

export interface CafeMenuRow {
    name: string
    category: string
    price: number
    description: string | null
    is_signature: boolean
}

export interface CafeMenuData {
    slug: string
    name: string
    items: CafeMenuRow[]
}

export interface CafeMenuInput {
    databaseUrl: string | undefined
    slug: string
    category?: string
    limit: number
}

function cafeMenuFilter(cafeId: string | SQL, category?: string): SQL {
    const conditions: SQL[] = [
        sql`cafe_menu_items.cafe_id = ${cafeId}`,
        sql`cafe_menu_items.is_available = true`,
    ]
    if (category) {
        conditions.push(sql`cafe_menu_items.category = ${category}`)
    }
    return whereClause(conditions)
}

/** The ids behind `getCafeMenu`, in the same order. */
export async function getCafeMenuItemIds(
    input: CafeMenuInput,
): Promise<string[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const result = await db.execute(sql`
            SELECT cafe_menu_items.id
            FROM cafe_menu_items
            JOIN cafes ON cafes.id = cafe_menu_items.cafe_id
            WHERE ${whereClause([
                ...publicCafeConditions(),
                sql`cafes.slug = ${input.slug}`,
                cafeMenuFilter(sql`cafes.id`, input.category),
            ])}
            ORDER BY cafe_menu_items.sort_order ASC,
                     cafe_menu_items.name ASC,
                     cafe_menu_items.id ASC
            LIMIT ${input.limit}
        `)
        return rowsOf<{ id: string }>(result).map((row) => row.id)
    })
}

export async function getCafeMenu(
    input: CafeMenuInput,
): Promise<CafeMenuData | null> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const cafeResult = await db.execute(sql`
            SELECT cafes.id, cafes.slug, cafes.name
            FROM cafes
            WHERE ${whereClause([...publicCafeConditions(), sql`cafes.slug = ${input.slug}`])}
            LIMIT 1
        `)
        interface CafeRow {
            id: string
            slug: string
            name: string
        }
        const cafe = rowsOf<CafeRow>(cafeResult)[0]
        if (!cafe) return null

        const result = await db.execute(sql`
            SELECT cafe_menu_items.name,
                   cafe_menu_items.category,
                   cafe_menu_items.price,
                   cafe_menu_items.description,
                   cafe_menu_items.is_signature
            FROM cafe_menu_items
            WHERE ${cafeMenuFilter(cafe.id, input.category)}
            ORDER BY cafe_menu_items.sort_order ASC,
                     cafe_menu_items.name ASC,
                     cafe_menu_items.id ASC
            LIMIT ${input.limit}
        `)
        interface Row {
            name: string
            category: string
            price: number | string
            description: string | null
            is_signature: boolean | null
        }
        return {
            slug: toPlainText(cafe.slug, 80),
            name: toPlainText(cafe.name, 80),
            items: rowsOf<Row>(result).map((row) => ({
                name: toPlainText(row.name, 80),
                category: toPlainText(row.category, 40),
                price: Number(row.price),
                description: toNullablePlainText(row.description, 160),
                is_signature: row.is_signature ?? false,
            })),
        }
    })
}

export interface CafeReviewRow {
    id: string
    rating: number
    comment: string
    created_at: string
    verified_visit: boolean
    likes: number
    author: { display_name: string; username: string } | null
}

export interface CafeReviewsData {
    slug: string
    name: string
    average_rating: number | null
    total_reviews: number
    reviews: CafeReviewRow[]
}

export interface CafeReviewsInput {
    databaseUrl: string | undefined
    slug: string
    limit: number
}

export async function getCafeReviews(
    input: CafeReviewsInput,
): Promise<CafeReviewsData | null> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const cafeResult = await db.execute(sql`
            SELECT cafes.id,
                   cafes.slug,
                   cafes.name,
                   cafe_rating_stats.average_rating AS average_rating,
                   cafe_rating_stats.total_reviews AS total_reviews
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause([...publicCafeConditions(), sql`cafes.slug = ${input.slug}`])}
            LIMIT 1
        `)
        interface CafeRow {
            id: string
            slug: string
            name: string
            average_rating: number | string | null
            total_reviews: number | string | null
        }
        const cafe = rowsOf<CafeRow>(cafeResult)[0]
        if (!cafe) return null

        const result = await db.execute(sql`
            SELECT reviews.id,
                   reviews.rating,
                   reviews.comment,
                   reviews.created_at,
                   reviews.is_verified_visit,
                   reviews.likes_count,
                   "user".name AS display_name,
                   "user".username AS username,
                   coalesce("user".is_private, false) AS is_private
            FROM reviews
            LEFT JOIN "user" ON "user".id = reviews.user_id
            WHERE reviews.cafe_id = ${cafe.id}
              AND reviews.status = 'published'
            ORDER BY reviews.created_at DESC NULLS LAST,
                     reviews.id DESC
            LIMIT ${input.limit}
        `)
        interface Row {
            id: string
            rating: number
            comment: string
            created_at: Date | string | null
            is_verified_visit: boolean | null
            likes_count: number | null
            display_name: string | null
            username: string | null
            is_private: boolean | null
        }
        return {
            slug: toPlainText(cafe.slug, 80),
            name: toPlainText(cafe.name, 80),
            average_rating: roundRating(cafe.average_rating),
            total_reviews: Number(cafe.total_reviews ?? 0),
            reviews: rowsOf<Row>(result).map((row) => {
                const displayName = toPlainText(row.display_name, 60)
                const username = truncateText(
                    String(row.username ?? "").trim(),
                    40,
                )
                const isPrivate = row.is_private === true
                return {
                    id: row.id,
                    rating: row.rating,
                    comment: toPlainText(row.comment, 240),
                    created_at:
                        row.created_at instanceof Date
                            ? row.created_at.toISOString()
                            : row.created_at
                              ? new Date(row.created_at).toISOString()
                              : "",
                    verified_visit: row.is_verified_visit ?? false,
                    likes: Number(row.likes_count ?? 0),
                    author:
                        isPrivate || (!displayName && !username)
                            ? null
                            : { display_name: displayName, username },
                }
            }),
        }
    })
}

export interface CafeHoursData {
    slug: string
    name: string
    schedule: Record<string, string>
    open_now: boolean
    timezone: string
}

export interface CafeHoursInput {
    databaseUrl: string | undefined
    slug: string
    now?: Date
}

export async function getCafeHours(
    input: CafeHoursInput,
): Promise<CafeHoursData | null> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.operating_hours
            FROM cafes
            WHERE ${whereClause([...publicCafeConditions(), sql`cafes.slug = ${input.slug}`])}
            LIMIT 1
        `)
        interface Row {
            slug: string
            name: string
            operating_hours: unknown
        }
        const row = rowsOf<Row>(result)[0]
        if (!row) return null
        return {
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 80),
            schedule: compactWeeklySchedule(row.operating_hours),
            open_now: isCafeOpenNow(
                row.operating_hours,
                input.now ?? new Date(),
            ),
            timezone: "Asia/Manila",
        }
    })
}

export interface UpcomingEventResult {
    id: string
    title: string
    description: string | null
    start_date: string
    end_date: string | null
    location_name: string | null
    city: string | null
    province: string | null
    ticket_link: string | null
    is_national: boolean
    cafe_slug: string | null
}

export interface UpcomingEventsInput {
    databaseUrl: string | undefined
    city?: string
    limit: number
    now?: Date
}

function safeAbsoluteUrl(value: unknown): string | null {
    if (typeof value !== "string") return null
    const trimmed = value.trim()
    if (!/^https?:\/\//i.test(trimmed)) return null
    return trimmed.slice(0, 500)
}

export async function listUpcomingEvents(
    input: UpcomingEventsInput,
): Promise<UpcomingEventResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const now = input.now ?? new Date()
        const conditions: SQL[] = [
            sql`events.status = 'published'`,
            sql`events.start_date >= ${now.toISOString()}`,
            sql`(events.cafe_id IS NULL OR EXISTS (
                SELECT 1 FROM cafes
                WHERE cafes.id = events.cafe_id
                  AND ${whereClause(publicCafeConditions())}
            ))`,
        ]
        if (input.city) {
            conditions.push(
                sql`lower(events.city) = lower(${input.city})`,
            )
        }
        const result = await db.execute(sql`
            SELECT events.id,
                   events.title,
                   events.description,
                   events.start_date,
                   events.end_date,
                   events.location_name,
                   events.city,
                   events.province,
                   events.ticket_link,
                   events.is_national,
                   cafes.slug AS cafe_slug
            FROM events
            LEFT JOIN cafes ON cafes.id = events.cafe_id
            WHERE ${whereClause(conditions)}
            ORDER BY events.start_date ASC, events.id ASC
            LIMIT ${input.limit}
        `)
        interface Row {
            id: string
            title: string
            description: string | null
            start_date: Date | string
            end_date: Date | string | null
            location_name: string | null
            city: string | null
            province: string | null
            ticket_link: string | null
            is_national: boolean | null
            cafe_slug: string | null
        }
        const isoDate = (value: Date | string | null): string | null => {
            if (value === null || value === undefined) return null
            return value instanceof Date
                ? value.toISOString()
                : new Date(value).toISOString()
        }
        return rowsOf<Row>(result).map((row) => ({
            id: row.id,
            title: toPlainText(row.title, 120),
            description: toNullablePlainText(row.description, 200),
            start_date: isoDate(row.start_date) ?? "",
            end_date: isoDate(row.end_date),
            location_name: toNullablePlainText(row.location_name, 120),
            city: toNullablePlainText(row.city, 60),
            province: toNullablePlainText(row.province, 60),
            ticket_link: safeAbsoluteUrl(row.ticket_link),
            is_national: row.is_national ?? false,
            cafe_slug: row.cafe_slug
                ? toPlainText(row.cafe_slug, 80)
                : null,
        }))
    })
}

export interface HiddenGemResult {
    slug: string
    name: string
    city: string
    province: string
    rating: number | null
    reviews: number
    price: string
    finding_hint?: string
    url: string
}

export interface HiddenGemsInput {
    databaseUrl: string | undefined
    city?: string
    limit: number
    siteBase: string
}

export async function findHiddenGems(
    input: HiddenGemsInput,
): Promise<HiddenGemResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const conditions: SQL[] = [
            ...publicCafeConditions(),
            sql`cafes.is_hidden_gem = true`,
        ]
        if (input.city) {
            conditions.push(
                sql`cafes.city_municipality ILIKE ${`%${escapeLikePattern(input.city)}%`} ESCAPE '\\'`,
            )
        }
        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.city_municipality AS city,
                   cafes.province AS province,
                   cafes.finding_hint,
                   cafes.price_level AS price,
                   cafe_rating_stats.average_rating AS average_rating,
                   cafe_rating_stats.total_reviews AS total_reviews
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause(conditions)}
            ORDER BY cafe_rating_stats.average_rating DESC NULLS LAST,
                     cafes.slug ASC
            LIMIT ${input.limit}
        `)
        interface Row {
            slug: string
            name: string
            city: string
            province: string
            finding_hint: string | null
            price: string
            average_rating: number | string | null
            total_reviews: number | string | null
        }
        return rowsOf<Row>(result).map((row) => {
            const hint = toNullablePlainText(row.finding_hint, 160)
            return {
                slug: toPlainText(row.slug, 80),
                name: toPlainText(row.name, 80),
                city: toPlainText(row.city, 60),
                province: toPlainText(row.province, 60),
                rating: roundRating(row.average_rating),
                reviews: Number(row.total_reviews ?? 0),
                price: row.price,
                ...(hint ? { finding_hint: hint } : {}),
                url: siteUrl(
                    input.siteBase,
                    `/cafes/${encodeURIComponent(row.slug)}`,
                ),
            }
        })
    })
}

export interface FeatureSearchInput {
    databaseUrl: string | undefined
    city?: string
    province?: string
    region?: string
    area?: string
    features: string[]
    price?: string
    style?: string
    limit: number
    offset?: number
    sortBy?: "rating" | "distance" | "recent" | "reviews"
    siteBase: string
    now?: Date
}

const FEATURE_COLUMNS: Record<string, SQL> = {
    wifi: sql`cafes.has_wifi = true`,
    sockets: sql`cafes.has_sockets = true`,
    aircon: sql`cafes.has_aircon = true`,
    parking: sql`cafes.has_parking = true`,
    outdoor: sql`cafes.has_outdoor_seating = true`,
    "pet-friendly": sql`cafes.is_pet_friendly = true`,
    "work-friendly": sql`cafes.is_work_friendly = true`,
    food: sql`cafes.serves_food = true`,
    halal: sql`cafes.is_halal_certified = true`,
    decaf: sql`cafes.has_decaf = true`,
    "non-dairy": sql`cafes.has_non_dairy = true`,
    smoking: sql`cafes.has_smoking = true`,
}

export const KNOWN_FEATURES = Object.keys(FEATURE_COLUMNS)

export async function searchCafesWithFeatures(
    input: FeatureSearchInput,
): Promise<CafeSearchResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const conditions: SQL[] = [...publicCafeConditions()]
        if (input.city) {
            conditions.push(
                sql`cafes.city_municipality ILIKE ${`%${escapeLikePattern(input.city)}%`} ESCAPE '\\'`,
            )
        }
        if (input.province) {
            conditions.push(
                sql`cafes.province ILIKE ${`%${escapeLikePattern(input.province)}%`} ESCAPE '\\'`,
            )
        }
        if (input.region) {
            conditions.push(
                sql`cafes.region ILIKE ${`%${escapeLikePattern(input.region)}%`} ESCAPE '\\'`,
            )
        }
        if (input.area) {
            conditions.push(
                sql`coalesce(cafes.area, '') ILIKE ${`%${escapeLikePattern(input.area)}%`} ESCAPE '\\'`,
            )
        }
        for (const feature of input.features) {
            const condition = FEATURE_COLUMNS[feature]
            if (condition) conditions.push(condition)
        }
        if (input.price) {
            conditions.push(
                sql`cafes.price_level = ${input.price}::price_level`,
            )
        }
        if (input.style) {
            conditions.push(
                sql`cafes.coffee_style = ${input.style}::coffee_style`,
            )
        }
        const orderBy =
            input.sortBy === "reviews"
                ? sql`cafes.is_verified DESC, cafe_rating_stats.total_reviews DESC NULLS LAST, cafes.slug ASC`
                : input.sortBy === "recent"
                  ? sql`cafes.is_verified DESC, cafes.created_at DESC NULLS LAST, cafes.slug ASC`
                  : sql`cafes.is_verified DESC, cafe_rating_stats.average_rating DESC NULLS LAST, cafes.slug ASC`
        const offset = Math.max(0, Math.trunc(input.offset ?? 0))
        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.city_municipality AS city,
                   cafes.price_level AS price,
                   cafes.tags,
                   cafes.operating_hours,
                   cafe_rating_stats.average_rating AS average_rating
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause(conditions)}
            ORDER BY ${orderBy}
            LIMIT ${input.limit}
            OFFSET ${offset}
        `)
        interface Row {
            slug: string
            name: string
            city: string
            price: string
            tags: string[] | null
            operating_hours: unknown
            average_rating: number | string | null
        }
        const now = input.now ?? new Date()
        return rowsOf<Row>(result).map((row) => ({
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 80),
            city: toPlainText(row.city, 60),
            rating: roundRating(row.average_rating),
            price: row.price,
            open_now: isCafeOpenNow(row.operating_hours, now),
            tags: (row.tags ?? [])
                .map((tag) => toPlainText(tag, 24))
                .filter((tag) => tag.length > 0)
                .slice(0, 5),
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.slug)}`,
            ),
        }))
    })
}

export interface TopRatedResult {
    slug: string
    name: string
    city: string
    rating: number | null
    reviews: number
    price: string
    open_now: boolean
    url: string
}

export interface TopRatedInput {
    databaseUrl: string | undefined
    city: string
    limit: number
    siteBase: string
    now?: Date
}

export async function getTopRatedCafes(
    input: TopRatedInput,
): Promise<TopRatedResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const conditions: SQL[] = [
            ...publicCafeConditions(),
            sql`lower(cafes.city_municipality) = lower(${input.city})`,
        ]
        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.city_municipality AS city,
                   cafes.price_level AS price,
                   cafes.operating_hours,
                   cafe_rating_stats.average_rating AS average_rating,
                   cafe_rating_stats.total_reviews AS total_reviews
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause(conditions)}
            ORDER BY cafe_rating_stats.average_rating DESC NULLS LAST,
                     cafe_rating_stats.total_reviews DESC NULLS LAST,
                     cafes.slug ASC
            LIMIT ${input.limit}
        `)
        interface Row {
            slug: string
            name: string
            city: string
            price: string
            operating_hours: unknown
            average_rating: number | string | null
            total_reviews: number | string | null
        }
        const now = input.now ?? new Date()
        return rowsOf<Row>(result).map((row) => ({
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 80),
            city: toPlainText(row.city, 60),
            rating: roundRating(row.average_rating),
            reviews: Number(row.total_reviews ?? 0),
            price: row.price,
            open_now: isCafeOpenNow(row.operating_hours, now),
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.slug)}`,
            ),
        }))
    })
}

export interface CityCountResult {
    city: string
    province: string
    count: number
}

export async function listCities(input: {
    databaseUrl: string | undefined
    limit: number
}): Promise<CityCountResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const result = await db.execute(sql`
            SELECT cafes.city_municipality AS city,
                   cafes.province AS province,
                   count(*)::int AS count
            FROM cafes
            WHERE ${whereClause(publicCafeConditions())}
            GROUP BY cafes.city_municipality, cafes.province
            ORDER BY count(*) DESC,
                     cafes.city_municipality ASC,
                     cafes.province ASC
            LIMIT ${input.limit}
        `)
        interface Row {
            city: string
            province: string
            count: number | string
        }
        return rowsOf<Row>(result).map((row) => ({
            city: toPlainText(row.city, 80),
            province: toPlainText(row.province, 80),
            count: Number(row.count ?? 0),
        }))
    })
}

export interface CafeStatsResult {
    scope: string
    city: string | null
    total_cafes: number
    total_cities: number
    average_rating: number | null
    cafes_with_wifi: number
    cafes_with_aircon: number
    cafes_pet_friendly: number
    cafes_work_friendly: number
    hidden_gems: number
    verified_cafes: number
}

export async function getCafeStats(input: {
    databaseUrl: string | undefined
    city?: string
}): Promise<CafeStatsResult> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const conditions: SQL[] = [...publicCafeConditions()]
        if (input.city) {
            conditions.push(
                sql`cafes.city_municipality ILIKE ${`%${escapeLikePattern(input.city)}%`} ESCAPE '\\'`,
            )
        }
        const result = await db.execute(sql`
            SELECT count(*)::int AS total_cafes,
                   count(DISTINCT (cafes.city_municipality, cafes.province))::int AS total_cities,
                   avg(cafe_rating_stats.average_rating) AS average_rating,
                   count(*) FILTER (WHERE cafes.has_wifi = true)::int AS cafes_with_wifi,
                   count(*) FILTER (WHERE cafes.has_aircon = true)::int AS cafes_with_aircon,
                   count(*) FILTER (WHERE cafes.is_pet_friendly = true)::int AS cafes_pet_friendly,
                   count(*) FILTER (WHERE cafes.is_work_friendly = true)::int AS cafes_work_friendly,
                   count(*) FILTER (WHERE cafes.is_hidden_gem = true)::int AS hidden_gems,
                   count(*) FILTER (WHERE cafes.is_verified = true)::int AS verified_cafes
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause(conditions)}
        `)
        interface Row {
            total_cafes: number
            total_cities: number
            average_rating: number | string | null
            cafes_with_wifi: number
            cafes_with_aircon: number
            cafes_pet_friendly: number
            cafes_work_friendly: number
            hidden_gems: number
            verified_cafes: number
        }
        const row = rowsOf<Row>(result)[0]
        return {
            scope: input.city ? input.city : "all",
            city: input.city ?? null,
            total_cafes: Number(row?.total_cafes ?? 0),
            total_cities: Number(row?.total_cities ?? 0),
            average_rating: roundRating(row?.average_rating),
            cafes_with_wifi: Number(row?.cafes_with_wifi ?? 0),
            cafes_with_aircon: Number(row?.cafes_with_aircon ?? 0),
            cafes_pet_friendly: Number(row?.cafes_pet_friendly ?? 0),
            cafes_work_friendly: Number(row?.cafes_work_friendly ?? 0),
            hidden_gems: Number(row?.hidden_gems ?? 0),
            verified_cafes: Number(row?.verified_cafes ?? 0),
        }
    })
}

export interface CafeCompareView {
    slug: string
    name: string
    city: string
    prov: string
    addr: string
    desc?: string
    price: string
    style: string | null
    rating: number | null
    reviews: number
    open_now: boolean
    amenities: string[]
    url: string
}

const AMENITY_COLUMNS: Array<{ key: string; column: string }> = [
    { key: "wifi", column: "has_wifi" },
    { key: "sockets", column: "has_sockets" },
    { key: "aircon", column: "has_aircon" },
    { key: "parking", column: "has_parking" },
    { key: "outdoor", column: "has_outdoor_seating" },
    { key: "pet-friendly", column: "is_pet_friendly" },
    { key: "work-friendly", column: "is_work_friendly" },
    { key: "food", column: "serves_food" },
    { key: "halal", column: "is_halal_certified" },
    { key: "decaf", column: "has_decaf" },
    { key: "non-dairy", column: "has_non_dairy" },
    { key: "smoking", column: "has_smoking" },
]

export async function getCafeCompareView(input: {
    databaseUrl: string | undefined
    slug: string
    siteBase: string
    now?: Date
}): Promise<CafeCompareView | null> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const result = await db.execute(sql`
            SELECT cafes.slug,
                   cafes.name,
                   cafes.city_municipality AS city,
                   cafes.province AS prov,
                   cafes.address_display AS addr,
                   cafes.description AS desc,
                   cafes.price_level AS price,
                   cafes.coffee_style AS style,
                   cafes.operating_hours,
                   cafes.has_wifi, cafes.has_sockets, cafes.has_aircon,
                   cafes.has_parking, cafes.has_outdoor_seating,
                   cafes.is_pet_friendly, cafes.is_work_friendly,
                   cafes.serves_food, cafes.is_halal_certified,
                   cafes.has_decaf, cafes.has_non_dairy,
                   cafes.has_smoking,
                   cafe_rating_stats.average_rating AS average_rating,
                   cafe_rating_stats.total_reviews AS total_reviews
            FROM cafes
            LEFT JOIN cafe_rating_stats
                   ON cafe_rating_stats.cafe_id = cafes.id
            WHERE ${whereClause([...publicCafeConditions(), sql`cafes.slug = ${input.slug}`])}
            LIMIT 1
        `)
        interface Row {
            slug: string
            name: string
            city: string
            prov: string
            addr: string
            desc: string | null
            price: string
            style: string | null
            operating_hours: unknown
            average_rating: number | string | null
            total_reviews: number | string | null
            [key: string]: unknown
        }
        const row = rowsOf<Row>(result)[0]
        if (!row) return null
        const desc = toNullablePlainText(row.desc, 160)
        const amenities = AMENITY_COLUMNS.filter(
            (entry) => row[entry.column] === true,
        ).map((entry) => entry.key)
        return {
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 80),
            city: toPlainText(row.city, 60),
            prov: toPlainText(row.prov, 60),
            addr: toPlainText(row.addr, 120),
            ...(desc ? { desc } : {}),
            price: row.price,
            style: row.style ?? null,
            rating: roundRating(row.average_rating),
            reviews: Number(row.total_reviews ?? 0),
            open_now: isCafeOpenNow(
                row.operating_hours,
                input.now ?? new Date(),
            ),
            amenities,
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.slug)}`,
            ),
        }
    })
}

export interface ComparableMenuItem {
    id: string
    cafe_slug: string
    cafe_name: string
    name: string
    category: string
    price: number
    description: string | null
    is_signature: boolean
    url: string
}

export interface MenuComparisonResult {
    items: ComparableMenuItem[]
    price_range: { min: number; max: number } | null
    avg_price: number | null
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
    return UUID_PATTERN.test(value)
}

export async function compareMenuItems(input: {
    databaseUrl: string | undefined
    itemIds: string[]
    siteBase: string
}): Promise<MenuComparisonResult> {
    if (input.itemIds.length === 0) {
        return { items: [], price_range: null, avg_price: null }
    }
    const rows = await withPlatformDatabase(input.databaseUrl, async (db) => {
        const idList = sql.join(
            input.itemIds.map((id) => sql`${id}::uuid`),
            sql`, `,
        )
        const result = await db.execute(sql`
            SELECT cafe_menu_items.id,
                   cafes.slug AS cafe_slug,
                   cafes.name AS cafe_name,
                   cafe_menu_items.name,
                   cafe_menu_items.category,
                   cafe_menu_items.price,
                   cafe_menu_items.description,
                   cafe_menu_items.is_signature
            FROM cafe_menu_items
            JOIN cafes ON cafes.id = cafe_menu_items.cafe_id
            WHERE ${whereClause([
                ...publicCafeConditions(),
                sql`cafe_menu_items.is_available = true`,
                sql`cafe_menu_items.id IN (${idList})`,
            ])}
        `)
        interface Row {
            id: string
            cafe_slug: string
            cafe_name: string
            name: string
            category: string
            price: number | string
            description: string | null
            is_signature: boolean | null
        }
        return rowsOf<Row>(result)
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    const items: ComparableMenuItem[] = []
    for (const id of input.itemIds) {
        const row = byId.get(id)
        if (!row) continue
        items.push({
            id: row.id,
            cafe_slug: toPlainText(row.cafe_slug, 80),
            cafe_name: toPlainText(row.cafe_name, 80),
            name: toPlainText(row.name, 80),
            category: toPlainText(row.category, 40),
            price: Number(row.price),
            description: toNullablePlainText(row.description, 160),
            is_signature: row.is_signature ?? false,
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.cafe_slug)}/menu`,
            ),
        })
    }
    if (items.length === 0) {
        return { items, price_range: null, avg_price: null }
    }
    const prices = items.map((item) => item.price)
    return {
        items,
        price_range: { min: Math.min(...prices), max: Math.max(...prices) },
        avg_price: Math.round(
            prices.reduce((sum, price) => sum + price, 0) / prices.length,
        ),
    }
}

export const GROUNDS_INFO = {
    platform: "GroundsPH",
    url: "https://grounds.ph",
    description:
        "GroundsPH is a community-driven coffee discovery platform for the Philippines, helping people find, review, and share cafes.",
    features: [
        { name: "Cafe Directory", description: "Browse public cafes across the Philippines with amenities, prices, hours, and locations." },
        { name: "Reviews & Ratings", description: "Read and write reviews for cafes, rate visits, and help others discover good coffee." },
        { name: "Cafe Crawls", description: "Plan and share curated cafe crawl routes for coffee hopping with friends." },
        { name: "Collections", description: "Save cafes to personal collections and share curated lists with the community." },
        { name: "Blog", description: "Read articles about Philippine coffee culture, cafe guides, and community stories." },
        { name: "Maps", description: "Find cafes near you on an interactive map with locations and details." },
        { name: "Events", description: "Discover upcoming coffee events, meetups, and tastings." },
        { name: "Community", description: "Follow other coffee enthusiasts and share your coffee journey." },
        { name: "Hidden Gems", description: "Discover lesser-known cafes that the community loves, flagged by GroundsPH curation." },
        { name: "Badges & Leaderboards", description: "Earn badges for contributions and compete on monthly leaderboards." },
    ],
    how_to: [
        {
            action: "Find a cafe",
            steps: [
                "Use search or browse by city and region",
                "Filter by amenities such as wifi, sockets, or pet-friendly",
                "Check ratings, reviews, and hours before visiting",
            ],
        },
        {
            action: "Write a review",
            steps: [
                "Open a cafe page and choose Write a Review",
                "Rate the visit and add photos or notes",
                "Share your thoughts on coffee, ambiance, and service",
            ],
        },
        {
            action: "Create a crawl",
            steps: [
                "Open Crawls and create a new crawl",
                "Add cafe stops and arrange the route",
                "Add notes for each stop and publish",
            ],
        },
        {
            action: "Save favorites",
            steps: [
                "Tap the heart on any cafe",
                "Review saved cafes in Favorites",
                "Use collections to organize longer lists",
            ],
        },
    ],
    notes: [
        "Data is community-maintained and user-submitted.",
        "Cafe information may change; confirm hours and details before visiting.",
        "Hidden gems come from GroundsPH curation, not a rating heuristic.",
    ],
} as const
