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
import { isCafeOpenNow } from "./time"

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

export async function searchMenuItems(
    input: MenuSearchInput,
): Promise<MenuSearchResult[]> {
    return withPlatformDatabase(input.databaseUrl, async (db) => {
        const pattern = `%${escapeLikePattern(input.q)}%`
        const conditions: SQL[] = [
            ...publicCafeConditions(),
            sql`cafe_menu_items.is_available = true`,
            sql`cafe_menu_items.name ILIKE ${pattern} ESCAPE '\\'`,
        ]
        const result = await db.execute(sql`
            SELECT cafes.slug AS cafe_slug,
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

        interface Row {
            cafe_slug: string
            item_name: string
            price: number | string
        }

        return rowsOf<Row>(result).map((row) => ({
            cafe_slug: toPlainText(row.cafe_slug, 80),
            item: toPlainText(row.item_name, 60),
            price: Number(row.price),
            url: siteUrl(
                input.siteBase,
                `/cafes/${encodeURIComponent(row.cafe_slug)}/menu`,
            ),
        }))
    })
}

export interface NearbyCafeResult {
    slug: string
    name: string
    distance_m: number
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
                   ${distance} AS distance_m
            FROM cafes
            WHERE ${whereClause(conditions)}
            ORDER BY ${distance} ASC, cafes.slug ASC
            LIMIT ${input.limit}
        `)

        interface Row {
            slug: string
            name: string
            distance_m: number | string
        }

        return rowsOf<Row>(result).map((row) => ({
            slug: toPlainText(row.slug, 80),
            name: toPlainText(row.name, 60),
            distance_m: Math.max(0, Math.round(Number(row.distance_m))),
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
